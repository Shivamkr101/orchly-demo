/**
 * Google Analytics 4 Data API client (Node) for the Tinybird sync: the workspace's connection, a
 * proactively refreshed token, and runReport paginated by `offset` with 401 refresh-and-retry, 429/5xx
 * backoff and a `sampled` flag. GA4 returns `date` as 'YYYYMMDD'; callers convert to 'YYYY-MM-DD'.
 */
// Permanent-vs-transient classification is shared with GSC: same OAuth, same 401/403/404 semantics.
import { googleApiError } from '@/lib/gsc/client';
import { openOAuthData, sealOAuthData } from '@/lib/crypto/connection-secrets';
import { fetchWithRetry } from '@/lib/http/retry';
import { googleClient } from '@/lib/integrations/oauth/credentials';
import type { Json, Tables } from '@/types/database';
import type { Db } from '@/lib/supabase/db';

export const GA_PROVIDER = 'google_analytics';
const GA_API = 'https://analyticsdata.googleapis.com/v1beta';
const ROW_LIMIT = 100000; // GA4 max rows per request

export interface GaConnection {
  id: string;
  workspace_id: string | null;
  config: { property_id?: string; [k: string]: unknown } | null;
  oauth_data: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    issued_at?: number;
    [k: string]: unknown;
  };
}

const jsonObject = (v: Json | null): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : {};

/** A GA connection's config column, as GA4 writes it. */
export const gaConfig = (config: Json | null): NonNullable<GaConnection['config']> => jsonObject(config);

/** A connections row as a GA connection: its JSON columns read as the shapes GA4 writes into them. */
export function gaConnection(row: Pick<Tables<'connections'>, 'id' | 'workspace_id' | 'config' | 'oauth_data'>): GaConnection {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    config: gaConfig(row.config),
    oauth_data: jsonObject(row.oauth_data) as GaConnection['oauth_data'],
  };
}

export interface GaReportRow {
  dims: string[];
  metrics: number[];
}
export interface GaReportResult {
  rows: GaReportRow[]; // empty when the call streamed via onPage
  sampled: boolean;
  rowCount: number; // rows seen across all pages, whether streamed or collected
}

function googleClientCreds(): { clientId: string; clientSecret: string } {
  const client = googleClient('analytics');
  if (!client) throw new Error('Google OAuth client credentials not configured (GOOGLE_ANALYTICS_CLIENT_ID / GOOGLE_CLIENT_ID and their secrets).');
  return client;
}

/** The active GA4 connection for a workspace (most recently used). */
export async function getGaConnection(admin: Db, workspaceId: string): Promise<GaConnection | null> {
  const { data, error } = await admin
    .from('connections')
    .select('id, workspace_id, config, oauth_data')
    .eq('workspace_id', workspaceId)
    .eq('provider', GA_PROVIDER)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`GA4 connection lookup failed: ${error.message}`);
  return (data as GaConnection) ?? null;
}

async function refreshGaToken(admin: Db, connection: GaConnection): Promise<string> {
  const oauth = openOAuthData(connection.oauth_data || {});
  if (!oauth.refresh_token) throw googleApiError('No refresh token available — user must reconnect Google Analytics.', 401);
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

export async function getActiveGaToken(admin: Db, connection: GaConnection): Promise<string> {
  const oauth = openOAuthData(connection.oauth_data || {});
  const ageSec = (Date.now() - (oauth.issued_at || 0)) / 1000;
  if (oauth.access_token && ageSec < (oauth.expires_in || 3600) * 0.8) return oauth.access_token;
  return refreshGaToken(admin, connection);
}

/** Called per response page when runReport streams; `sampled` reflects THAT page's metadata. */
export type GaPageHandler = (rows: GaReportRow[], meta: { sampled: boolean }) => Promise<void>;

/**
 * Run one GA4 runReport over [startDate,endDate] for the given dimensions/metrics, paginating offset until
 * all rows are retrieved. Refreshes on 401; backs off on 429/5xx. `sampled` is true when GA4 reports any
 * sampling metadata for the response.
 *
 * Pass `onPage` to STREAM: each page is handed to the callback and dropped, so peak memory is one page
 * instead of the whole report (a wide cube for a big property can exceed the 100k-row page several times
 * over). With `onPage` the returned `rows` is empty by design; `rowCount` still reports what was seen.
 */
export async function runReport(
  admin: Db,
  connection: GaConnection,
  opts: { propertyId: string; startDate: string; endDate: string; dimensions: string[]; metrics: string[] },
  onPage?: GaPageHandler,
): Promise<GaReportResult> {
  const url = `${GA_API}/properties/${opts.propertyId}:runReport`;
  let token = await getActiveGaToken(admin, connection);
  const all: GaReportRow[] = [];
  let rowCount = 0;
  let sampled = false;
  let offset = 0;

  for (;;) {
    const body = {
      dateRanges: [{ startDate: opts.startDate, endDate: opts.endDate }],
      dimensions: opts.dimensions.map((d) => ({ name: d })),
      metrics: opts.metrics.map((m) => ({ name: m })),
      limit: ROW_LIMIT,
      offset,
      returnPropertyQuota: false,
      keepEmptyRows: false,
    };

    const doFetch = () =>
      fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    const res = await fetchWithRetry(async () => {
      const first = await doFetch();
      if (first.status !== 401) return first;
      token = await refreshGaToken(admin, connection);
      return doFetch();
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw googleApiError(`GA4 runReport ${res.status}: ${t.slice(0, 300)}`, res.status);
    }

    const json = (await res.json()) as {
      rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[];
      rowCount?: number;
      metadata?: { samplingMetadatas?: unknown[] };
    };
    const rows = json.rows ?? [];
    const mapped = rows.map((r) => ({
      dims: (r.dimensionValues ?? []).map((d) => d.value ?? ''),
      metrics: (r.metricValues ?? []).map((m) => Number(m.value ?? 0) || 0),
    }));
    rowCount += mapped.length;
    const pageSampled = (json.metadata?.samplingMetadatas ?? []).length > 0;
    if (pageSampled) sampled = true;

    if (onPage) {
      if (mapped.length) await onPage(mapped, { sampled: pageSampled });
    } else {
      all.push(...mapped);
    }

    const total = json.rowCount ?? rowCount;
    offset += ROW_LIMIT;
    if (rows.length < ROW_LIMIT || offset >= total) break;
  }

  return { rows: all, sampled, rowCount };
}
