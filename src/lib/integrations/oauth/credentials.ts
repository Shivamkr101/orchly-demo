/** An OAuth app's client credentials, from the environment. */
export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

/**
 * `<PREFIX>_CLIENT_ID` and `<PREFIX>_CLIENT_SECRET`, as a pair or not at all. Picking the id and the
 * secret independently can pair one client's id with another's secret, which Google answers with
 * invalid_client: an error that reads exactly like the customer revoking their grant.
 */
export function envClient(prefix: string, env: Record<string, string | undefined> = process.env): OAuthClient | null {
  const clientId = env[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = env[`${prefix}_CLIENT_SECRET`]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/**
 * The Google client for one product: its own client when configured, else the shared GOOGLE_ one.
 * Sign-in and token refresh both use this, so a token is always refreshed by the client that issued it.
 */
export function googleClient(product: 'search_console' | 'analytics', env: Record<string, string | undefined> = process.env): OAuthClient | null {
  return envClient(product === 'search_console' ? 'GOOGLE_SEARCH_CONSOLE' : 'GOOGLE_ANALYTICS', env) ?? envClient('GOOGLE', env);
}
