import { appUrl } from '@/lib/app-url';
import type { OAuthApp, OAuthTokenResponse } from './apps';
import type { OAuthClient } from './credentials';

/**
 * Every provider sends the user back to the app's /oauth-callback page, which posts the code to
 * /api/integrations/oauth/callback. This is the redirect URI registered with each provider.
 */
function oauthRedirectUri(): string {
  return `${appUrl()}/oauth-callback`;
}

export function authorizationUrl(app: OAuthApp, client: OAuthClient, state: string): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: oauthRedirectUri(),
    scope: app.scope,
    response_type: 'code',
    state,
    ...app.authParams,
  });
  return `${app.authUrl}?${params.toString()}`;
}

export class TokenExchangeError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
  ) {
    super(`Token exchange failed: ${status} ${body.slice(0, 300)}`);
    this.name = 'TokenExchangeError';
  }

  /** The code was already redeemed or has expired. */
  get invalidGrant(): boolean {
    return /invalid_grant/i.test(this.body);
  }
}

export async function exchangeCode(app: OAuthApp, client: OAuthClient, code: string): Promise<OAuthTokenResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', ...app.tokenHeaders };
  const body = new URLSearchParams({ code, redirect_uri: oauthRedirectUri(), grant_type: 'authorization_code' });
  if (app.clientAuth === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`;
  } else {
    body.set('client_id', client.clientId);
    body.set('client_secret', client.clientSecret);
  }

  const res = await fetch(app.tokenUrl, { method: 'POST', headers, body, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new TokenExchangeError(res.status, await res.text().catch(() => ''));
  const token = (await res.json()) as OAuthTokenResponse & { ok?: boolean; error?: string };
  // Slack answers 200 with { ok: false, error } instead of an HTTP error.
  if (token.ok === false || !token.access_token) throw new TokenExchangeError(res.status, token.error ?? 'no access_token');
  return token;
}
