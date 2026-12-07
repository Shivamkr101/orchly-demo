/**
 * A tool that fails because a connection is missing or broken says so in a shape the chat can act
 * on: `needs_connection` renders a card that opens that integration's connect flow in the
 * conversation, instead of raw text like "Bing token refresh 400: invalid_grant". Tools declare
 * `connection`; the runner classifies failures here, so no tool writes its own reconnect handling.
 */
export interface NeedsConnection {
  /** integration provider id: bing_webmaster_tools, google_search_console, wordpress... */
  provider: string;
  action: 'connect' | 'reconnect';
  reason: string;
}

/** Credentials that were valid once and are not now: the person has to sign in again. */
const EXPIRED = /invalid_grant|expired|revoked|must reconnect|reconnect|unauthori[sz]ed|\b401\b|invalid[_ ]token|token has been|access denied|insufficient (scope|permission)/i;
/** Nothing connected at all. */
const MISSING = /not connected|no (active )?(\w+ )?connection|no access token|connect it in settings/i;

export function classifyConnectionProblem(provider: string, error: string): NeedsConnection | null {
  if (MISSING.test(error)) return { provider, action: 'connect', reason: error };
  if (EXPIRED.test(error)) return { provider, action: 'reconnect', reason: error };
  return null;
}

/** A failed tool result that asks for a connection. */
export function needsConnection(provider: string, action: NeedsConnection['action'], reason: string) {
  return { ok: false as const, error: reason, needs_connection: { provider, action, reason } satisfies NeedsConnection };
}
