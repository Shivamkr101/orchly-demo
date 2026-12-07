// Supabase API auth helper
// Extract user session from Supabase SSR cookies

import { publicEnv } from '@/lib/public-env';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { Database } from '@/types/database';
import { supabaseSecretKey } from './secret-key';

/** The subset of the Supabase user that API routes actually read. */
interface ApiUser {
  id: string;
  email?: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  role?: string;
}

/** A Supabase client on the request's auth cookies, which it reads and refreshes. */
export async function createCookieClient() {
  const cookieStore = await cookies();

  // @supabase/ssr handles the read/write side of the auth cookies for us.
  return createServerClient<Database>(
    publicEnv().supabaseUrl,
    publicEnv().supabaseKey,
    {
      cookies: {
        get(name: string) {
          return cookieStore.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          try {
            cookieStore.set(name, value, options);
          } catch (error) {
            // Setting cookies fails in a server component render; reading still works, which is all
            // a GET needs. A refreshed token is written on the next mutating request.
          }
        },
        remove(name: string, options: CookieOptions) {
          try {
            cookieStore.set(name, '', { ...options, maxAge: 0 });
          } catch (error) {
            // Same as above.
          }
        },
      },
    }
  );
}

/**
 * Create an authenticated Supabase client from the SSR cookies.
 *
 * The identity check is a LOCAL signature verification, not a call to the auth server.
 *
 * This project signs access tokens with an asymmetric key (ES256) and publishes the public half at
 * /auth/v1/.well-known/jwks.json, so `getClaims()` verifies the token with WebCrypto against a
 * cached JWKS. Measured: about 0.05-0.11ms, against roughly 290ms for the `getUser()` round trip it
 * replaces — on every one of ~90 authenticated routes. `getClaims()` still refreshes a session whose
 * access token is about to expire, and it falls back to a server call if the project ever moves back
 * to a symmetric secret, so this is not a behaviour change for either case.
 *
 * What this trades away: a session revoked mid-flight (sign-out, ban, deleted user) stays valid here
 * until its access token expires, because nothing asks the auth server. Two things bound that:
 *
 *   1. RLS is untouched. PostgREST validates the JWT itself on every query and every policy still
 *      runs, so what moved off the network is "is this token authentic", never "may this user see
 *      this row". Authorization is not weakened.
 *   2. The window is the access-token lifetime (one hour by default).
 *
 * For operations where an hour of stale revocation is not acceptable — billing, API-key issuance,
 * account or member deletion — use `createStrictlyAuthenticatedClient` below, which pays the round
 * trip deliberately.
 */
export async function createAuthenticatedClient(request?: NextRequest) {
  const supabase = await createCookieClient();

  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;

  if (error || !claims?.sub) {
    return {
      client: null,
      user: null,
      error: error?.message || 'No valid session found',
    };
  }

  // Shaped like the `getUser()` result for the fields routes read, so callers need no changes.
  const user: ApiUser = {
    id: claims.sub,
    email: claims.email,
    user_metadata: (claims.user_metadata as Record<string, unknown>) || {},
    app_metadata: (claims.app_metadata as Record<string, unknown>) || {},
    role: claims.role,
  };

  return { client: supabase, user, error: null };
}

/**
 * Same as `createAuthenticatedClient`, but asks the auth server whether the session is still live
 * rather than trusting a valid signature.
 *
 * Costs a network round trip (~290ms). Worth it only where acting on a session that was revoked
 * minutes ago would be harmful: billing changes, issuing or revoking credentials, deleting an
 * account, removing a member.
 */
export async function createStrictlyAuthenticatedClient(request?: NextRequest) {
  const supabase = await createCookieClient();

  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      client: null,
      user: null,
      error: error?.message || 'No valid session found',
    };
  }

  return { client: supabase, user, error: null };
}

/**
 * Create admin Supabase client (bypasses RLS)
 * Use sparingly and only when necessary
 */
export function createAdminClient() {
  return createClient<Database>(
    publicEnv().supabaseUrl,
    supabaseSecretKey() ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
