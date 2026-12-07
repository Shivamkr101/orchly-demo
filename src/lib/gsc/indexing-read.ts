/**
 * The Indexing tab's reads, cached. Inspection data changes only when an inspection runs (the 05:00 UTC
 * job, "Run now", "Inspect now"), and each bumps its own version (bumpIndexingVersion), so the tab can
 * cache for hours without retiring the 'organic' caches. Page totals come from the coverage summary, so
 * a page turn is one indexed range read, not an exact count over every URL.
 */
import { log } from '@/lib/log';
import { bumpDataVersion, withViewCache, type DataDomain } from '@/lib/cache/redis-cache';
import { cachedQueryPipeOrganic } from '@/lib/tinybird/query';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import type { Db } from '@/lib/supabase/db';

/*
 * Its own version key (dv:{ws}:gsc-indexing), through the shared data-version machinery, so an
 * indexing snapshot retires only indexing reads and leaves the rest of Organic cached.
 */
const INDEXING_DOMAIN: DataDomain = 'gsc-indexing';

/** Retire every cached Indexing read for a workspace. Called after inspection results are written. */
export function bumpIndexingVersion(workspaceId: string): Promise<void> {
  return bumpDataVersion(workspaceId, INDEXING_DOMAIN);
}

export interface CoverageCount { coverage_state: string; count: number }
interface IndexingSection { section: string; total: number; indexed: number; notIndexed: number; states: Record<string, number> }
export interface IndexingOverview {
  summary: CoverageCount[];
  timeseries: { date: string; coverage_state: string; count: number }[];
  sections: IndexingSection[] | null;
  range: { date_from: string; date_to: string };
}

const UNKNOWN_STATE = 'URL is unknown to Google';

/** Live coverage counts, aggregated in SQL (a plain select stops at PostgREST's 1000-row cap). */
export async function coverageCounts(admin: Db, workspaceId: string, siteUrl: string): Promise<CoverageCount[]> {
  const { data, error } = await admin.rpc('gsc_coverage_state_counts', { p_workspace_id: workspaceId, p_site_url: siteUrl });
  if (error) throw new Error(`coverage counts: ${error.message}`);
  const merged = new Map<string, number>();
  for (const r of (data ?? []) as { coverage_state: string | null; url_count: number | string }[]) {
    const k = r.coverage_state || UNKNOWN_STATE;
    merged.set(k, (merged.get(k) ?? 0) + Number(r.url_count));
  }
  return [...merged].map(([coverage_state, count]) => ({ coverage_state, count }));
}

/** Summary (latest snapshot) + daily series + the by-section rollup, in one cached payload. */
export function readIndexingOverview(
  admin: Db, workspaceId: string, siteUrl: string, range: { date_from: string; date_to: string },
): Promise<IndexingOverview> {
  return withViewCache<IndexingOverview>({
    workspaceId,
    domain: INDEXING_DOMAIN,
    view: 'gsc-indexing-overview:v1',
    params: { siteUrl, range },
    isEmpty: (v) => !v.summary.length,
    compute: async () => {
      const [ts, sec] = await Promise.all([
        admin.from('gsc_indexing_daily').select('date, coverage_state, count')
          .eq('workspace_id', workspaceId).eq('site_url', siteUrl)
          .gte('date', range.date_from).lte('date', range.date_to)
          .order('date', { ascending: true }),
        admin.rpc('gsc_indexing_sections', { p_workspace_id: workspaceId, p_site_url: siteUrl }),
      ]);
      if (ts.error) throw new Error(`indexing series: ${ts.error.message}`);
      const timeseries = (ts.data ?? []) as IndexingOverview['timeseries'];

      // Summary = the most recent snapshot's counts; before the first snapshot, count live.
      const latest = timeseries.reduce<string | null>((m, r) => (!m || r.date > m ? r.date : m), null);
      const summary = latest
        ? timeseries.filter((r) => r.date === latest).map((r) => ({ coverage_state: r.coverage_state, count: r.count }))
        : await coverageCounts(admin, workspaceId, siteUrl);

      // Sections is a secondary view: a failure there must not take the chart down with it.
      if (sec.error) log.warn('Indexing sections query failed', { route: 'gsc/indexing', err: sec.error.message });
      const sections = sec.error ? null : ((sec.data ?? []) as { section: string; total: number; indexed: number; not_indexed: number; states: Record<string, number> | null }[])
        .map((r) => ({ section: r.section, total: Number(r.total), indexed: Number(r.indexed), notIndexed: Number(r.not_indexed), states: r.states ?? {} }));

      return { summary, timeseries, sections, range };
    },
  });
}

const PAGE_COLUMNS = 'page_url, page_title, coverage_state, verdict, indexing_status, robots_state, page_fetch_state, google_canonical, user_canonical, crawled_as, is_mobile_friendly, last_crawled_at, last_inspected_at, rich_result_types, rich_results_verdict, inspection_result_link, sitemaps, referring_urls';
export const INDEXING_SORTABLE = new Set(['impressions', 'page_url', 'coverage_state', 'last_crawled_at', 'last_inspected_at']);

/*
 * Search impressions per page over the indexing chart's period, from the same per-page table the
 * Organic dashboard reads (gsc_page_daily via gsc_dimension). Without them the list is a set of
 * coverage states with nothing to say which page matters: a 404 nobody saw is not worth fixing.
 */
const IMPRESSION_PAGES = 20000;
async function pageImpressions(workspaceId: string, siteUrl: string, range: string): Promise<Map<string, number>> {
  const period = resolvePeriod(new URLSearchParams({ range }));
  const rows = await cachedQueryPipeOrganic<{ dim: string; impressions: number }>('gsc_dimension', {
    workspace_id: workspaceId, site_url: siteUrl, ...period,
    dimension: 'page', sort_metric: 'impressions', trend: 'highest', sort_dir: 'desc', limit: IMPRESSION_PAGES, offset: 0,
  });
  return new Map(rows.map((r) => [r.dim, Number(r.impressions) || 0]));
}

/** Every URL of the list (one state, or all), paged past PostgREST's row cap. */
async function allPageUrls(admin: Db, workspaceId: string, siteUrl: string, status: string | null): Promise<string[]> {
  const out: string[] = [];
  for (let from = 0; ; from += 1000) {
    let q = admin.from('gsc_pages').select('page_url').eq('workspace_id', workspaceId).eq('site_url', siteUrl);
    if (status) q = q.eq('coverage_state', status);
    const { data, error } = await q.order('page_url').range(from, from + 999);
    if (error) throw new Error(`indexing urls: ${error.message}`);
    out.push(...(data ?? []).map((r) => (r as { page_url: string }).page_url));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * One page of the URL list. No count: the table's total is the coverage summary. `hasMore` (read one
 * row past the page) keeps the pager honest if the summary lags a live change.
 */
export function readIndexingPages(
  admin: Db, workspaceId: string, siteUrl: string,
  v: { status: string | null; sort: string; asc: boolean; limit: number; offset: number; range: string },
): Promise<{ rows: Record<string, unknown>[]; hasMore: boolean; limit: number; offset: number }> {
  return withViewCache({
    workspaceId,
    domain: INDEXING_DOMAIN,
    view: 'gsc-indexing-pages:v2',
    params: { siteUrl, ...v },
    isEmpty: (r) => !r.rows.length,
    compute: async () => {
      const impressions = await pageImpressions(workspaceId, siteUrl, v.range).catch((e) => {
        // The list still answers without them; the column then shows dashes.
        log.warn('indexing impressions', { error: (e as Error).message });
        return null;
      });
      const withImpr = (rows: Record<string, unknown>[]) =>
        rows.map((r) => ({ ...r, impressions: impressions ? impressions.get(String(r.page_url)) ?? 0 : null }));

      if (v.sort === 'impressions' && impressions) {
        // The order lives in Tinybird and the rows in Postgres: order the URLs here, then read one page.
        const urls = await allPageUrls(admin, workspaceId, siteUrl, v.status);
        const imp = (u: string) => impressions.get(u) ?? 0;
        urls.sort((a, b) => (v.asc ? imp(a) - imp(b) : imp(b) - imp(a)) || a.localeCompare(b));
        const slice = urls.slice(v.offset, v.offset + v.limit + 1);
        if (!slice.length) return { rows: [], hasMore: false, limit: v.limit, offset: v.offset };
        const { data, error } = await admin.from('gsc_pages').select(PAGE_COLUMNS)
          .eq('workspace_id', workspaceId).eq('site_url', siteUrl).in('page_url', slice.slice(0, v.limit));
        if (error) throw new Error(`indexing pages: ${error.message}`);
        const byUrl = new Map(((data ?? []) as unknown as Record<string, unknown>[]).map((r) => [String(r.page_url), r]));
        const rows = slice.slice(0, v.limit).map((u) => byUrl.get(u)).filter((r): r is Record<string, unknown> => !!r);
        return { rows: withImpr(rows), hasMore: slice.length > v.limit, limit: v.limit, offset: v.offset };
      }

      let q = admin.from('gsc_pages').select(PAGE_COLUMNS).eq('workspace_id', workspaceId).eq('site_url', siteUrl);
      if (v.status) q = q.eq('coverage_state', v.status);
      const sortCol = v.sort === 'impressions' ? 'last_inspected_at' : v.sort;
      const { data, error } = await q.order(sortCol, { ascending: v.asc, nullsFirst: false }).range(v.offset, v.offset + v.limit);
      if (error) throw new Error(`indexing pages: ${error.message}`);
      const rows = (data ?? []) as unknown as Record<string, unknown>[];
      return { rows: withImpr(rows.slice(0, v.limit)), hasMore: rows.length > v.limit, limit: v.limit, offset: v.offset };
    },
  });
}
