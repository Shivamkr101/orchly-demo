import { publicEnv } from '@/lib/public-env';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { signinStateCookieName, signinStateKey, verifySigninState } from '@/lib/auth/google-signin';
import { googleSigninClient } from '@/lib/auth/google-signin-client';
import { appReturnOrigin } from '@/lib/security/app-origin';
import { log } from '@/lib/log';
import { route, RouteError } from '@/lib/route';

export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/google/callback  { code, state }  -> { session, user }
 *
 * Called by the /auth-callback page with what Google sent back. Redeems the code only when the
 * state matches this browser's signed, unexpired cookie from /api/auth/google/start (login CSRF),
 * using the PKCE verifier from that cookie, then signs in to Supabase with Google's ID token.
 */
export const POST = route({ access: 'public' }, async ({ req: request }) => {
  const client = googleSigninClient();
  if (!client) throw new RouteError(500, 'Google sign-in is not configured');

  const origin = appReturnOrigin(request.nextUrl.origin);
  const secure = origin.startsWith('https://');
  const cookieName = signinStateCookieName(secure);
  const body = (await request.json().catch(() => ({}))) as { code?: unknown; state?: unknown };
  const code = typeof body.code === 'string' ? body.code : '';
  const state = typeof body.state === 'string' ? body.state : '';

  const fail = (error: string, status = 400) => {
    const res = NextResponse.json({ error, code: 'signin_failed' }, { status });
    // One use per state, success or not.
    res.cookies.set(cookieName, '', { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 0 });
    return res;
  };

  if (!code) return fail('Missing authorization code');
  const check = verifySigninState(signinStateKey(client.clientSecret), request.cookies.get(cookieName)?.value, state);
  if (!check.ok) {
    log.warn('Refused sign-in state', { detail: check.reason });
    return fail(check.reason === 'expired' ? 'The sign-in link expired. Please try again.' : 'This sign-in did not start in this browser. Please try again.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: `${origin}/auth-callback`,
      grant_type: 'authorization_code',
      code_verifier: check.verifier,
    }),
    cache: 'no-store',
  });
  if (!tokenRes.ok) {
    // Google's error body names the problem (invalid_grant, redirect_uri_mismatch) and carries no secret.
    void log.error('Google token exchange failed', undefined, { status: tokenRes.status, body: (await tokenRes.text().catch(() => '')).slice(0, 200) });
    return fail('Failed to exchange code for tokens');
  }
  const tokens = (await tokenRes.json()) as { id_token?: string };
  if (!tokens.id_token) return fail('Google did not return an ID token');

  const supabase = createClient(publicEnv().supabaseUrl, publicEnv().supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: tokens.id_token });
  if (error || !data.session) {
    void log.error('Supabase sign-in failed', error);
    return fail(error?.message || 'Failed to complete authentication');
  }

  const res = NextResponse.json({ session: data.session, user: data.user });
  res.cookies.set(cookieName, '', { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 0 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
});
