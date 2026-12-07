/**
 * Bing Webmaster Tools API client. Auth is OAuth (bearer) on the `connections` row (provider
 * 'bing_webmaster_tools'), refreshed and rotated by getBingAccessToken. REST base
 * https://ssl.bing.com/webmaster/api.svc/json/{Method}: GET for reads, POST for submissions, and
 * responses wrapped as `{ d: <payload> }`.
 */
import type { Db } from '@/lib/supabase/db';
import { log } from '@/lib/log';
import { openOAuthData, sealOAuthData } from '@/lib/crypto/connection-secrets';

const BING_PROVIDER = 'bing_webmaster_tools';
const BASE = 'https://ssl.bing.com/webmaster/api.svc/json';

export interface BingConnection {
  id: string;
  workspace_id: string;
  config?: { api_key?: string } | null;
  oauth_data?: {
    api_key?: string;
    access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string; issued_at?: number;
  } | null;
}

/** One row of a Bing stats endpoint. Each method has its own fields, so values are read defensively. */
export type BingStatRow = { Date?: string } & Record<string, unknown>;

/** GetUrlInfo: Bing's closest analogue to GSC URL Inspection. */
export interface BingUrlInfo {
  IsPage?: boolean;
  HttpStatus?: number;
  LastCrawledDate?: string;
  DiscoveryDate?: string;
  DocumentSize?: number;
  AnchorCount?: number;
  TotalChildUrlCount?: number;
}

/** Most-recently-updated active Bing connection for a workspace. */
export async function getBingConnection(admin: Db, workspaceId: string): Promise<BingConnection | null> {
  const { data } = await admin
    .from('connections')
    .select('id, workspace_id, config, oauth_data')
    .eq('provider', BING_PROVIDER)
    .eq('workspace_id', workspaceId)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as BingConnection | null) ?? null;
}

const TOKEN_URL = 'https://www.bing.com/webmasters/oauth/token';

type BingOAuthData = {
  access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string; issued_at?: number;
  api_key?: string;
}

// Bing rotates refresh tokens (each single-use), so persist BOTH new tokens on every refresh.
async function refreshBingToken(admin: Db, connectionId: string, od: BingOAuthData): Promise<string> {
  const clientId = process.env.BING_WEBMASTER_CLIENT_ID || '';
  const clientSecret = process.env.BING_WEBMASTER_CLIENT_SECRET || '';
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: od.refresh_token ?? '',
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  if (!res.ok) {
    // invalid_grant means this user's refresh token is dead and only a reconnect brings it back. The
    // wording is matched by deriveSyncState(), which turns it into "Reconnect needed" on the dashboard.
    // invalid_client is OUR app credential (BING_WEBMASTER_CLIENT_ID/SECRET), which no reconnect fixes.
    const body = (await res.text().catch(() => '')).slice(0, 200);
    const dead = /invalid_grant/i.test(body);
    throw new Error(`Bing token refresh ${res.status}: ${body}${dead ? ' (must reconnect Bing Webmaster Tools)' : ''}`);
  }
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; token_type?: string };
  const next: BingOAuthData = {
    access_token: t.access_token,
    refresh_token: t.refresh_token ?? od.refresh_token,
    expires_in: t.expires_in,
    token_type: t.token_type,
    issued_at: Date.now(),
  };
  const { error } = await admin.from('connections').update({ oauth_data: sealOAuthData(next), updated_at: new Date().toISOString() }).eq('id', connectionId);
  // Bing has already rotated the refresh token, so a lost write here kills the connection on the next
  // refresh. The access token in hand still works for this run, so say so loudly and carry on.
  if (error) log.error('Bing refreshed token could not be saved; the next refresh will fail', error, { connection_id: connectionId });
  return t.access_token;
}

/** A valid access token for the connection, refreshing (and persisting rotation) when near expiry. */
export async function getBingAccessToken(admin: Db, connection: BingConnection): Promise<string> {
  const od = openOAuthData(connection.oauth_data ?? {}) as BingOAuthData;
  if (!od.access_token) throw new Error('Bing connection has no OAuth token');
  const ttlMs = (od.expires_in ?? 3600) * 1000;
  const age = Date.now() - (od.issued_at ?? 0);
  if (od.refresh_token && age > ttlMs * 0.8) return refreshBingToken(admin, connection.id, od);
  return od.access_token;
}

async function bingGetOAuth<T>(method: string, accessToken: string, params: Record<string, string> = {}): Promise<T> {
  const qs = new URLSearchParams(params);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await fetch(`${BASE}/${method}${suffix}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Bing ${method} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
  const json = (await res.json()) as { d?: T } | null;
  return (json?.d ?? json) as T;
}

/** Verified sites via OAuth (bearer), normalized to { url, verified }. */
export async function listBingSitesOAuth(accessToken: string): Promise<{ url: string; verified: boolean }[]> {
  const rows = await bingGetOAuth<{ Url?: string; url?: string; IsVerified?: boolean }[] | null>('GetUserSites', accessToken);
  return (rows ?? []).map((s) => ({ url: s.Url ?? s.url ?? '', verified: s.IsVerified ?? true })).filter((s) => s.url);
}

/** A stats endpoint (GetRankAndTrafficStats / GetQueryStats / GetPageStats) via OAuth → row array. */
export async function bingStatsOAuth(method: string, accessToken: string, siteUrl: string): Promise<BingStatRow[]> {
  return (await bingGetOAuth<BingStatRow[] | null>(method, accessToken, { siteUrl })) ?? [];
}

/** Per-URL index/crawl info via OAuth (Bing's closest analogue to GSC URL Inspection). */
export async function getBingUrlInfoOAuth(accessToken: string, siteUrl: string, url: string): Promise<BingUrlInfo> {
  return bingGetOAuth<BingUrlInfo>('GetUrlInfo', accessToken, { siteUrl, url });
}

/** Submit URLs for instant indexing via OAuth (bearer). */
export async function submitBingUrlsOAuth(accessToken: string, siteUrl: string, urls: string[]): Promise<void> {
  if (!urls.length) return;
  const res = await fetch(`${BASE}/SubmitUrlbatch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' },
    body: JSON.stringify({ siteUrl, urlList: urls }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Bing SubmitUrlbatch ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
}
