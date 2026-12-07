import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import { createSigninState, SIGNIN_STATE_TTL_MS, signinStateCookieName, signinStateKey } from '@/lib/auth/google-signin';
import { googleSigninClient } from '@/lib/auth/google-signin-client';
import { appReturnOrigin } from '@/lib/security/app-origin';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * GET /api/auth/google/start  -> 302 to Google, with a signed state + PKCE cookie set.
 *
 * Production Google sign-in on Orchly's own domain (see lib/auth/google-signin.ts for why it is
 * custom and what the cookie protects against). Replaces the auth-initiate edge function.
 */
export const GET = route({ access: 'public' }, async ({ req: request }) => {
  const client = googleSigninClient();
  const origin = appReturnOrigin(request.nextUrl.origin);
  if (!client) {
    void log.error('Google sign-in client is not configured');
    return NextResponse.redirect(new URL('/signin?error=auth_failed', origin));
  }

  const signin = createSigninState(signinStateKey(client.clientSecret));
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: `${origin}/auth-callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state: signin.state,
    code_challenge: signin.challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  const secure = origin.startsWith('https://');
  res.cookies.set(signinStateCookieName(secure), signin.cookie, {
    httpOnly: true,
    secure,
    // Lax: sent on the top-level GET back from Google, never on cross-site subrequests.
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(SIGNIN_STATE_TTL_MS / 1000),
  });
  res.headers.set('Cache-Control', 'no-store');
  return res;
});
