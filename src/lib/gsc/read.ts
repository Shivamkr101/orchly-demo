/**
 * GSC reads for consumers outside the dashboard (shared reports). A site with no data yet returns
 * [], which the daily sync fills in.
 */
import { queryPipe, type PipeName } from '@/lib/tinybird/query';
import type { PipeParams } from '@/lib/analytics/params';
import type { Db } from '@/lib/supabase/db';

export interface PageMetric { page_url: string; clicks: number; impressions: number; ctr: number; position: number }
export interface QueryMetric { query: string; clicks: number; impressions: number; ctr: number; position: number }
export interface DailyMetric { date: string; total_clicks: number; total_impressions: number; avg_ctr: number; avg_position: number }

interface Range { workspaceId: string; siteUrl: string; dateFrom: string; dateTo: string; limit?: number }

async function tb<T>(pipe: PipeName, params: PipeParams): Promise<T[]> {
  try {
    return await queryPipe<T>(pipe, params);
  } catch {
    // These reads enrich a report; an unavailable analytics store leaves that part empty.
    return [];
  }
}

// `_admin` is unused: every read here comes from the analytics store.
export async function getPageMetrics(_admin: Db, r: Range): Promise<PageMetric[]> {
  const rows = await tb<{ page: string; clicks: number; impressions: number; ctr: number; position: number }>('gsc_page_metrics', {
    workspace_id: r.workspaceId, site_url: r.siteUrl, date_from: r.dateFrom, date_to: r.dateTo, limit: r.limit ?? 1000,
  });
  return rows.map((x) => ({ page_url: x.page, clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position }));
}

export async function getQueryMetrics(_admin: Db, r: Range): Promise<QueryMetric[]> {
  return tb<QueryMetric>('gsc_query_metrics', {
    workspace_id: r.workspaceId, site_url: r.siteUrl, date_from: r.dateFrom, date_to: r.dateTo, limit: r.limit ?? 1000,
  });
}

export async function getSiteDaily(_admin: Db, r: Range): Promise<DailyMetric[]> {
  const rows = await tb<{ bucket: string; clicks: number; impressions: number; ctr: number; position: number }>('gsc_timeseries_totals', {
    workspace_id: r.workspaceId, site_url: r.siteUrl, date_from: r.dateFrom, date_to: r.dateTo, granularity: 'day',
  });
  return rows.map((x) => ({ date: x.bucket, total_clicks: x.clicks, total_impressions: x.impressions, avg_ctr: x.ctr, avg_position: x.position }));
}
