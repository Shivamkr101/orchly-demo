/**
 * The "connected but not finished" state of Google integrations. A grant alone syncs nothing: GA4
 * needs a property and GSC a site picked. Treating a bare grant as "Connected" hides that, and a user
 * who misses the one post-redirect modal never finds out (0 of 3 GA4 connections ever picked one).
 */

/** Machine-readable failure reasons returned by /api/integrations/ga4/properties. */
type GoogleSetupFailCode =
  | 'reconnect_required'
  | 'scope_missing'
  | 'api_disabled'
  | 'upstream_error';

export interface GoogleSetupError {
  code: GoogleSetupFailCode;
  /** Sentence shown to the user. */
  message: string;
  /** True when the only way forward is running OAuth again. */
  needsReconnect: boolean;
}

/**
 * Turn a failed properties response into something actionable. A blanket "Failed to load
 * properties" reads like a network blip and leaves users retrying a dropdown that can never
 * populate.
 */
export function describeGoogleSetupError(status: number, body: unknown): GoogleSetupError {
  const answer = body as { code?: GoogleSetupFailCode; error?: unknown } | null;
  const code: GoogleSetupFailCode = answer?.code ?? 'upstream_error';
  switch (code) {
    case 'reconnect_required':
      return {
        code,
        message: 'This connection has expired. Reconnect Google Analytics to continue.',
        needsReconnect: true,
      };
    case 'scope_missing':
      return {
        code,
        message: 'This connection was authorised before we could read Analytics. Reconnect to grant access.',
        needsReconnect: true,
      };
    case 'api_disabled':
      return {
        code,
        message: 'The Google Analytics Admin API is not enabled for this project. Contact support.',
        needsReconnect: false,
      };
    default:
      return {
        code: 'upstream_error',
        message: answer?.error
          ? `Could not reach Google Analytics (${String(answer.error).slice(0, 120)})`
          : `Could not reach Google Analytics (HTTP ${status}).`,
        needsReconnect: false,
      };
  }
}

/** A connection row, narrowed to the fields that decide whether setup is finished. */
export interface ConnectionSetupInput {
  provider: string;
  config?: Record<string, unknown> | null;
}

/**
 * Where each provider keeps its "which property/site" choice. Only GA4 stores it on the
 * connection; GSC and Bing use their own tables, so callers supply those as flags.
 */
export interface SelectionState {
  /** A row exists in `gsc_site_configs` for this workspace. undefined while still loading. */
  hasGscSite?: boolean;
  /** A row exists in `bing_site_configs` for this workspace. undefined while still loading. */
  hasBingSite?: boolean;
}

/**
 * True when a connection is authorised but still unusable because no property/site is chosen.
 * Returns false while the relevant lookup is still loading (undefined), so the UI never flashes
 * a spurious "Action required" before it knows.
 */
export function isSetupIncomplete(conn: ConnectionSetupInput, sel: SelectionState = {}): boolean {
  switch (conn.provider) {
    case 'google_analytics':
      return !conn.config?.property_id;
    case 'google_search_console':
      return sel.hasGscSite === false;
    case 'bing_webmaster_tools':
      return sel.hasBingSite === false;
    default:
      return false;
  }
}

/** Short label for the amber "not finished" badge on an integration row. */
export function setupIncompleteLabel(provider: string): string {
  return provider === 'google_analytics' ? 'Select a property' : 'Select a site';
}
