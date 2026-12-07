/**
 * Bing search performance -> Tinybird (bing_totals_daily / bing_query_daily / bing_page_daily). Bing
 * returns the whole trailing window per call, so each sync re-appends it and rows repeat until the
 * ReplacingMergeTree merges on ingested_at: every reader must use FINAL or clicks are overcounted. The
 * tables are small, so there is no delete-before-append. Bing has no country or device dimension.
 */
import { ingest } from '@/lib/analytics/write';
import { toTbDateTime } from '@/lib/tinybird/events';
import type { BingStatRow } from './client';
import { utcDay } from '@/lib/dates/utc';

// ASP.NET JSON date: "/Date(1774335600000-0700)/" -> local calendar date "YYYY-MM-DD".
export function bingDate(s: string): string {
  const m = /\/Date\((\d+)([+-]\d{4})?\)\//.exec(s || '');
  if (!m) return '';
  const ms = Number(m[1]);
  let offMin = 0;
  if (m[2]) { const sign = m[2][0] === '-' ? -1 : 1; offMin = sign * (Number(m[2].slice(1, 3)) * 60 + Number(m[2].slice(3, 5))); }
  return utcDay(ms + offMin * 60000);
}

export type GetStats = (method: string) => Promise<BingStatRow[]>;

const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export interface BingSyncResult { totals: number; queries: number; pages: number }

/** Fetch all Bing stats for a site and (re)ingest the three datasources. */
export async function syncBingSite(workspaceId: string, siteUrl: string, getStats: GetStats): Promise<BingSyncResult> {
  const ingestedAt = toTbDateTime(new Date());
  const [rank, queryStats, pageStats] = await Promise.all([
    getStats('GetRankAndTrafficStats'),
    getStats('GetQueryStats'),
    getStats('GetPageStats'),
  ]);

  const queryRows = queryStats.map((r) => {
    const impressions = num(r.Impressions);
    const pos = num(r.AvgImpressionPosition);
    return {
      workspace_id: workspaceId, site_url: siteUrl, date: bingDate(r.Date ?? ''),
      query: str(r.Query), clicks: num(r.Clicks), impressions,
      sum_position: pos > 0 ? pos * impressions : 0, ingested_at: ingestedAt,
    };
  }).filter((r) => r.date);

  // The API puts the page URL in the `Query` field.
  const pageRows = pageStats.map((r) => {
    const impressions = num(r.Impressions);
    const pos = num(r.AvgImpressionPosition);
    return {
      workspace_id: workspaceId, site_url: siteUrl, date: bingDate(r.Date ?? ''),
      page: str(r.Query), clicks: num(r.Clicks), impressions,
      sum_position: pos > 0 ? pos * impressions : 0, ingested_at: ingestedAt,
    };
  }).filter((r) => r.date);

  // Daily position (impression-weighted) comes from the query rows, keyed by date.
  const posByDate = new Map<string, { sum_position: number; pos_impr: number }>();
  for (const q of queryRows) {
    if (!q.sum_position) continue;
    const g = posByDate.get(q.date) ?? { sum_position: 0, pos_impr: 0 };
    g.sum_position += q.sum_position; g.pos_impr += q.impressions;
    posByDate.set(q.date, g);
  }

  // Totals: clicks/impressions from GetRankAndTrafficStats; position from the query aggregate above.
  const totalsRows = rank.map((r) => {
    const date = bingDate(r.Date ?? '');
    const p = posByDate.get(date);
    return {
      workspace_id: workspaceId, site_url: siteUrl, date,
      clicks: num(r.Clicks), impressions: num(r.Impressions),
      sum_position: p?.sum_position ?? 0, pos_impressions: p?.pos_impr ?? 0, ingested_at: ingestedAt,
    };
  }).filter((r) => r.date);

  await Promise.all([
    ingest('bing_totals_daily', totalsRows),
    ingest('bing_query_daily', queryRows),
    ingest('bing_page_daily', pageRows),
  ]);

  return { totals: totalsRows.length, queries: queryRows.length, pages: pageRows.length };
}
