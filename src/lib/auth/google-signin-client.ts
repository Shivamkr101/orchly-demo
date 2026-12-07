/**
 * Which Google OAuth client signs people in. Free of server-only imports, so the public configuration
 * can say whether one is set (src/lib/public-env.ts) without the browser ever seeing the values.
 */

/** GOOGLE_SIGNIN_CLIENT_ID/SECRET when set, else GOOGLE_CLIENT_ID/SECRET. Never one of each. */
export function googleSigninClient(env: Record<string, string | undefined> = process.env): { clientId: string; clientSecret: string } | null {
  const pairs: Array<[string | undefined, string | undefined]> = [
    [env.GOOGLE_SIGNIN_CLIENT_ID, env.GOOGLE_SIGNIN_CLIENT_SECRET],
    [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET],
  ];
  for (const [clientId, clientSecret] of pairs) if (clientId?.trim() && clientSecret?.trim()) return { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
  return null;
}
