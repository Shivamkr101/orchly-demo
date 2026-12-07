/**
 * Google Search Console API client (Node) for the Tinybird sync: tokens refreshed proactively and
 * persisted back to `connections.oauth_data`, and searchAnalytics.query paginated by startRow with a
 * 401 refresh-and-retry and 429/5xx backoff. Connections are provider 'google_search_console'.
 */
import { openOAuthData, sealOAuthData } from '@/lib/crypto/connection-secrets';
import { fetchWithRetry } from '@/lib/http/retry';
import { googleClient } from '@/lib/integrations/oauth/credentials';
import type { Db } from '@/lib/supabase/db';

export const GSC_PROVIDER = 'google_search_console';
const GSC_API_BASE = 'https://searchconsole.googleapis.com/webmasters/v3/sites';
const ROW_LIMIT = 25000; // GSC max rows per request

export interface GscConnection {
  id: string;
  workspace_id: string;
  oauth_data: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    issued_at?: number;
    [k: string]: unknown;
  };
}

export interface GscRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

function googleClientCreds(): { clientId: string; clientSecret: string } {
  const client = googleClient('search_console');
  if (!client) throw new Error('Google OAuth client credentials not configured (GOOGLE_SEARCH_CONSOLE_CLIENT_ID / GOOGLE_CLIENT_ID and their secrets).');
  return client;
}

/**
 * A Google failure the customer has to fix (revoked grant, no permission on the property, property gone).
 * Retrying spends quota and Inngest runs on an outcome that cannot change, so callers mark these
 * non-retriable and the daily scheduler stops re-queueing the site. See isPermanentGoogleError().
 */
export function googleApiError(message: string, status: number): Error & { permanent: boolean; status: number } {
  const err = new Error(message) as Error & { permanent: boolean; status: number };
  err.status = status;
  err.permanent = status === 401 || status === 403 || status === 404;
  return err;
}

/** True when an error came back from googleApiError() flagged as the customer's to fix, not ours to retry. */
export function isPermanentGoogleError(err: unknown): boolean {
  return Boolean((err as { permanent?: boolean } | null)?.permanent);
}

/** Fetch the active GSC connection for a workspace (the most recently used active one). */
export async function getGscConnection(admin: Db, workspaceId: string): Promise<GscConnection | null> {
  const { data, error } = await admin
    .from('connections')
    .select('id, workspace_id, oauth_data')
    .eq('workspace_id', workspaceId)
    .eq('provider', GSC_PROVIDER)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`GSC connection lookup failed: ${error.message}`);
  return (data as GscConnection) ?? null;
}

export async function refreshGscToken(admin: Db, connection: GscConnection): Promise<string> {
  const oauth = openOAuthData(connection.oauth_data || {});
  if (!oauth.refresh_token) throw googleApiError('No refresh token available — user must reconnect GSC.', 401);
  const { clientId, clientSecret } = googleClientCreds();

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: oauth.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw googleApiError(`Google token refresh failed (${res.status}): ${t.slice(0, 200)}`, res.status);
  }
  const tokenData = await res.json();
  const updated = {
    ...oauth,
    access_token: tokenData.access_token,
    expires_in: tokenData.expires_in ?? 3600,
    issued_at: Date.now(),
    ...(tokenData.refresh_token ? { refresh_token: tokenData.refresh_token } : {}),
  };
  // Stored sealed; kept in memory in the clear for the rest of this run.
  await admin.from('connections').update({ oauth_data: sealOAuthData(updated), updated_at: new Date().toISOString() }).eq('id', connection.id);
  connection.oauth_data = updated;
  return tokenData.access_token as string;
}

/** Return a valid access token, refreshing proactively when within 20% of TTL. */
export async function getActiveGscToken(admin: Db, connection: GscConnection): Promise<string> {
  const oauth = openOAuthData(connection.oauth_data || {});
  const ageSec = (Date.now() - (oauth.issued_at || 0)) / 1000;
  if (oauth.access_token && ageSec < (oauth.expires_in || 3600) * 0.8) return oauth.access_token;
  return refreshGscToken(admin, connection);
}

export interface SearchAnalyticsOptions {
  siteUrl: string;
  startDate: string;
  endDate: string;
  dimensions: string[];
  dataState?: 'all' | 'final';
  /** Search Console dimension filters (ANDed), e.g. `{ dimension: 'query', operator: 'includingRegex', expression }`. RE2 syntax. */
  filters?: { dimension: string; operator: 'equals' | 'contains' | 'notContains' | 'includingRegex' | 'excludingRegex'; expression: string }[];
  /** Stop after this many rows (one request when at most 25,000). Unset: every row. */
  maxRows?: number;
}

/**
 * Stream GSC searchAnalytics for [startDate, endDate], yielding ONE PAGE (up to ROW_LIMIT rows) at a
 * time. Refreshes the token on 401 and retries; backs off on 429/5xx. `dataState` 'all' includes fresh
 * (still-revising) data — use for the trailing re-sync window.
 *
 * Paging is streamed rather than collected because a single day for a large site is 40+ pages / hundreds
 * of MB of rows: buffering the whole result would blow the job's memory. Callers that ingest per page
 * (see lib/gsc/ingest.ts) keep memory flat at one page regardless of site size.
 */
export async function* streamSearchAnalytics(
  admin: Db,
  connection: GscConnection,
  opts: SearchAnalyticsOptions,
): AsyncGenerator<GscRow[], void, undefined> {
  const url = `${GSC_API_BASE}/${encodeURIComponent(opts.siteUrl)}/searchAnalytics/query`;
  let token = await getActiveGscToken(admin, connection);
  let startRow = 0;

  for (;;) {
    const body = {
      startDate: opts.startDate,
      endDate: opts.endDate,
      dimensions: opts.dimensions,
      rowLimit: opts.maxRows ? Math.min(ROW_LIMIT, opts.maxRows - startRow) : ROW_LIMIT,
      startRow,
      dataState: opts.dataState ?? 'final',
      type: 'web',
      ...(opts.filters?.length ? { dimensionFilterGroups: [{ groupType: 'and', filters: opts.filters }] } : {}),
    };

    const post = () =>
      fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const res = await fetchWithRetry(async () => {
      const first = await post();
      if (first.status !== 401) return first;
      token = await refreshGscToken(admin, connection);
      return post();
    });

    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw googleApiError(`GSC searchAnalytics ${res.status}: ${t.slice(0, 300)}`, res.status);
    }

    const json = (await res.json()) as { rows?: GscRow[] };
    const rows = json.rows ?? [];
    if (rows.length) yield rows;
    if (rows.length < body.rowLimit) return; // last page
    startRow += rows.length;
    if (opts.maxRows && startRow >= opts.maxRows) return;
  }
}

/**
 * Collect every page into one array. Only safe for LOW-cardinality dimension sets (e.g. the
 * [date,country,device] totals); for the atomic cube use streamSearchAnalytics.
 */
export async function querySearchAnalytics(
  admin: Db,
  connection: GscConnection,
  opts: SearchAnalyticsOptions,
): Promise<GscRow[]> {
  const all: GscRow[] = [];
  for await (const page of streamSearchAnalytics(admin, connection, opts)) all.push(...page);
  return all;
}
