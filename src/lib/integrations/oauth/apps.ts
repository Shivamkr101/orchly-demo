/**
 * The OAuth apps a workspace can connect through /api/integrations/oauth. The community
 * integrations register here; paid ones register from ee/server.ts. Each entry is everything the
 * flow needs to know about one provider's authorization server.
 */
import { createRegistry } from '@/lib/edition/registry';
import { envClient, googleClient, type OAuthClient } from './credentials';

export interface OAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  [field: string]: unknown;
}

export interface OAuthApp {
  /** The connection's provider id, as the integrations registry names it. */
  id: string;
  authUrl: string;
  tokenUrl: string;
  /** Exactly as the provider wants it in the authorization URL (separators differ). */
  scope: string;
  client: () => OAuthClient | null;
  /** How the token endpoint takes the client credentials. */
  clientAuth: 'basic' | 'body';
  authParams?: Record<string, string>;
  tokenHeaders?: Record<string, string>;
  /** Provider fields worth keeping beside the tokens (Slack's team id routes its events). */
  extraOAuthData?: (token: OAuthTokenResponse) => Record<string, unknown>;
}

export const oauthApps = createRegistry<OAuthApp>();

export function oauthAppFor(provider: string): OAuthApp | undefined {
  return oauthApps.list().find((app) => app.id === provider);
}

// A refresh token is only issued on the first consent unless consent is asked for again.
const GOOGLE_AUTH_PARAMS = { access_type: 'offline', prompt: 'consent' };

oauthApps.register(
  {
    id: 'google_search_console',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    client: () => googleClient('search_console'),
    clientAuth: 'basic',
    authParams: GOOGLE_AUTH_PARAMS,
  },
  {
    id: 'google_analytics',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    // Every GA4 call is a read: Admin API accountSummaries and keyEvents, Data API runReport.
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    client: () => googleClient('analytics'),
    clientAuth: 'basic',
    authParams: GOOGLE_AUTH_PARAMS,
  },
  {
    id: 'bing_webmaster_tools',
    authUrl: 'https://www.bing.com/webmasters/oauth/authorize',
    // Bing rotates refresh tokens (each is single-use); src/lib/bing/client.ts persists every new one.
    tokenUrl: 'https://www.bing.com/webmasters/oauth/token',
    // read = stats and inspection; manage = URL submission (instant indexing).
    scope: 'webmaster.read webmaster.manage',
    client: () => envClient('BING_WEBMASTER'),
    clientAuth: 'body',
  },
);
