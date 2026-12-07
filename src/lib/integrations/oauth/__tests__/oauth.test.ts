import { afterEach, describe, expect, it, vi } from 'vitest';
import { oauthAppFor, type OAuthApp } from '../apps';
import { envClient, googleClient } from '../credentials';
import { authorizationUrl, exchangeCode, TokenExchangeError } from '../flow';
import { OAUTH_STATE_TTL_MS, signOAuthState, verifyOAuthState } from '../state';

const SECRET = 'state-secret';
const STATE = {
  provider: 'google_search_console',
  workspaceId: '11111111-1111-4111-8111-111111111111',
  workspaceSlug: 'acme',
  userId: '22222222-2222-4222-8222-222222222222',
};
const client = { clientId: 'id', clientSecret: 'secret' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('OAuth state', () => {
  it('round-trips the provider, workspace, user and onboarding hints', () => {
    const raw = signOAuthState(SECRET, { ...STATE, onboarding: true, onboardingStep: 'brand_website' }, 1_000);
    expect(verifyOAuthState(SECRET, raw, 2_000)).toEqual({
      ok: true,
      state: { ...STATE, onboarding: true, onboardingStep: 'brand_website' },
    });
  });

  it('expires after ten minutes, with a short grace for clock skew', () => {
    const raw = signOAuthState(SECRET, STATE, 0);
    expect(verifyOAuthState(SECRET, raw, OAUTH_STATE_TTL_MS + 29_000).ok).toBe(true);
    expect(verifyOAuthState(SECRET, raw, OAUTH_STATE_TTL_MS + 31_000)).toMatchObject({ ok: false, error: expect.stringMatching(/expired/) });
  });

  it('refuses a state signed with another secret, edited, or malformed', () => {
    const raw = signOAuthState(SECRET, STATE);
    expect(verifyOAuthState('other', raw).ok).toBe(false);
    const [payload, sig] = raw.split('.');
    const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), ws: 'x' })).toString('base64url');
    expect(verifyOAuthState(SECRET, `${edited}.${sig}`).ok).toBe(false);
    for (const bad of [null, '', 'x', `${raw}.x`]) expect(verifyOAuthState(SECRET, bad).ok).toBe(false);
  });
});

describe('credentials', () => {
  it('takes a pair or nothing', () => {
    expect(envClient('BING', { BING_CLIENT_ID: 'a', BING_CLIENT_SECRET: 'b' })).toEqual({ clientId: 'a', clientSecret: 'b' });
    expect(envClient('BING', { BING_CLIENT_ID: 'a' })).toBeNull();
  });

  it("prefers a Google product's own client and falls back to the shared one as a pair", () => {
    const env = { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs', GOOGLE_SEARCH_CONSOLE_CLIENT_ID: 'only-an-id' };
    expect(googleClient('search_console', env)).toEqual({ clientId: 'g', clientSecret: 'gs' });
    expect(googleClient('analytics', { ...env, GOOGLE_ANALYTICS_CLIENT_ID: 'a', GOOGLE_ANALYTICS_CLIENT_SECRET: 'as' })).toEqual({
      clientId: 'a',
      clientSecret: 'as',
    });
  });
});

describe('flow', () => {
  it('builds the authorization URL with the app redirect URI and provider params', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://orchly.example.com');
    const url = new URL(authorizationUrl(oauthAppFor('google_search_console')!, client, 'st'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'id',
      redirect_uri: 'https://orchly.example.com/oauth-callback',
      response_type: 'code',
      state: 'st',
      access_type: 'offline',
      prompt: 'consent',
    });
  });

  it('sends client credentials by Basic auth or in the body, as the provider wants', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://orchly.example.com');
    const seen: { headers: Headers; body: URLSearchParams }[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      seen.push({ headers: new Headers(init.headers), body: new URLSearchParams(String(init.body)) });
      return Response.json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    });

    await exchangeCode(oauthAppFor('google_search_console')!, client, 'c1');
    await exchangeCode(oauthAppFor('bing_webmaster_tools')!, client, 'c2');

    expect(seen[0].headers.get('authorization')).toBe(`Basic ${Buffer.from('id:secret').toString('base64')}`);
    expect(seen[0].body.get('client_secret')).toBeNull();
    expect(seen[1].headers.get('authorization')).toBeNull();
    expect(Object.fromEntries(seen[1].body)).toMatchObject({ client_id: 'id', client_secret: 'secret', code: 'c2', grant_type: 'authorization_code' });
  });

  it('treats a 200 without a token (Slack-style) as a failure and spots a reused code', async () => {
    const app: OAuthApp = { ...oauthAppFor('bing_webmaster_tools')!, id: 'x' };
    vi.stubGlobal('fetch', async () => Response.json({ ok: false, error: 'invalid_code' }));
    await expect(exchangeCode(app, client, 'c')).rejects.toBeInstanceOf(TokenExchangeError);

    vi.stubGlobal('fetch', async () => new Response('{"error":"invalid_grant"}', { status: 400 }));
    const err = await exchangeCode(app, client, 'c').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TokenExchangeError);
    expect((err as TokenExchangeError).invalidGrant).toBe(true);
  });
});
