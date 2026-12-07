/**
 * Every Organic dashboard read, as plain functions over (ids, query string, pipe reader), shared by
 * the per-widget routes and /api/organic/overview so the two never disagree about a number. The
 * reader decides caching. Every workspace id, site and property comes from the authenticated
 * context, never the request.
 */
import { cachedQueryPipeOrganic, queryPipe, type PipeName, type PipeParams } from '@/lib/tinybird/query';
import { parseFilters, resolvePeriod } from '@/lib/gsc/dashboard';
import { parseGaFilters } from '@/lib/ga4/dashboard';
import { parseCombinedFilters } from './combined';

export type PipeReader = <T>(pipe: PipeName, params: PipeParams) => Promise<T[]>;
export const cachedReader: PipeReader = (pipe, params) => cachedQueryPipeOrganic(pipe, params);
export const rawReader: PipeReader = (pipe, params) => queryPipe(pipe, params);

export interface KpiMetric { value: number; prev: number; change: number | null }
export type KpiMap = Record<string, KpiMetric>;
export type Segment = { params: PipeParams; active: boolean };
type Invalid = { error: string; status: number };

/** Percent change, one decimal, null without a base. The one rule every Organic platform follows. */
export function pctChange(cur: number, prev: number): number | null {
  return prev > 0 ? Math.round((1000 * (cur - prev)) / prev) / 10 : null;
}
const metric = (c?: number | null, p?: number | null): KpiMetric => {
  const value = Number(c ?? 0);
  const prev = Number(p ?? 0);
  return { value, prev, change: pctChange(value, prev) };
};
/** Position: lower is better, so a positive change is an improvement (as on every other card). */
const positionMetric = (c?: number | null, p?: number | null): KpiMetric => {
  const value = Number(c ?? 0);
  const prev = Number(p ?? 0);
  return { value, prev, change: pctChange(prev, value) };
};

const GRANS = new Set(['day', 'week', 'month']);
const granularityOf = (sp: URLSearchParams) => (GRANS.has(sp.get('granularity') ?? '') ? (sp.get('granularity') as string) : 'day');
const intParam = (sp: URLSearchParams, k: string, def: number, min: number, max: number) =>
  Math.min(Math.max(parseInt(sp.get(k) ?? String(def), 10) || def, min), max);
const pageParams = (sp: URLSearchParams) => ({ limit: intParam(sp, 'limit', 25, 1, 200), offset: Math.max(parseInt(sp.get('offset') ?? '0', 10) || 0, 0) });
const current = <R extends { period?: string }>(rows: R[]) => rows.find((r) => r.period === 'current');
const previous = <R extends { period?: string }>(rows: R[]) => rows.find((r) => r.period === 'previous');
const withoutTotal = <R extends { total_rows?: number }>(rows: R[]) => ({
  total: Number(rows[0]?.total_rows ?? 0),
  rows: rows.map(({ total_rows: _t, ...r }) => r),
});

// Search Console

export interface GscIds { workspaceId: string; siteUrl: string }
interface GscKpiRow { period: string; clicks: number; impressions: number; ctr: number; position: number }

export async function gscKpis(ids: GscIds, sp: URLSearchParams, seg: Segment, read: PipeReader) {
  const period = resolvePeriod(sp);
  const { params, hasTextFilter } = parseFilters(sp);
  const rows = await read<GscKpiRow>(hasTextFilter || seg.active ? 'gsc_kpis_facts' : 'gsc_kpis_totals', {
    workspace_id: ids.workspaceId, site_url: ids.siteUrl, ...period, ...params, ...seg.params,
  });
  const cur = current(rows);
  const prev = previous(rows);
  return {
    period,
    kpis: {
      clicks: metric(cur?.clicks, prev?.clicks),
      impressions: metric(cur?.impressions, prev?.impressions),
      ctr: metric(cur?.ctr, prev?.ctr),
      position: positionMetric(cur?.position, prev?.position),
    } as KpiMap,
  };
}

export async function gscSeries(ids: GscIds, sp: URLSearchParams, seg: Segment, read: PipeReader) {
  const { date_from, date_to } = resolvePeriod(sp);
  const { params, hasTextFilter } = parseFilters(sp);
  const granularity = sp.get('granularity') ?? 'day';
  const series = await read<Record<string, unknown>>(hasTextFilter || seg.active ? 'gsc_timeseries_facts' : 'gsc_timeseries_totals', {
    workspace_id: ids.workspaceId, site_url: ids.siteUrl, date_from, date_to, granularity, ...params, ...seg.params,
  });
  return { series, granularity, range: { date_from, date_to } };
}

const GSC_DIMENSIONS = new Set(['query', 'page', 'country', 'device']);
const GSC_SORT = new Set(['clicks', 'impressions', 'ctr', 'position']);
const GSC_TRENDS = new Set(['highest', 'growing', 'declining']);
const KEYWORD_TYPES = new Set(['question', 'long_tail', 'short_tail', 'comparison', 'commercial']);

export async function gscDimension(ids: GscIds, sp: URLSearchParams, seg: Segment, read: PipeReader) {
  const dimension = sp.get('dimension') ?? 'query';
  if (!GSC_DIMENSIONS.has(dimension)) return { error: 'invalid dimension', status: 400 } as Invalid;
  const sortMetric = sp.get('sort_metric') ?? 'clicks';
  const sortDir = sp.get('sort_dir');
  const trend = sp.get('trend') ?? 'highest';
  const keywordType = sp.get('keyword_type');
  const { limit, offset } = pageParams(sp);
  const { params } = parseFilters(sp);
  const rows = await read<{ total_rows?: number } & Record<string, unknown>>('gsc_dimension', {
    workspace_id: ids.workspaceId, site_url: ids.siteUrl, ...resolvePeriod(sp),
    dimension,
    sort_metric: GSC_SORT.has(sortMetric) ? sortMetric : 'clicks',
    trend: GSC_TRENDS.has(trend) ? trend : 'highest',
    // explicit direction from the clicked column header; else position defaults asc (best first)
    sort_dir: sortDir === 'asc' || sortDir === 'desc' ? sortDir : (sortMetric === 'position' ? 'asc' : 'desc'),
    limit, offset,
    ...(keywordType && KEYWORD_TYPES.has(keywordType) ? { keyword_type: keywordType } : {}),
    // Growing / Declining rank by absolute change (a keyword that gained 400 clicks beats one that went
    // from 1 to 3), and New / Lost rankings need the rows that had data last period and none now.
    ...(sp.get('sort_abs') === '1' ? { sort_abs: 1 } : {}),
    ...(sp.get('include_lost') === '1' ? { include_lost: 1 } : {}),
    ...params,
    ...seg.params,
  });
  return { dimension, ...withoutTotal(rows), limit, offset };
}

/**
 * The first day a keyword had impressions in this period (mode=new) or the last day it had any in
 * the previous one (mode=lost), for the few keywords a ranking card shows. One daily-series read
 * per keyword, in parallel; the page's country/device/text filters apply as everywhere else.
 */
const SEEN_MAX = 10;
export async function gscSeen(ids: GscIds, sp: URLSearchParams, seg: Segment, read: PipeReader) {
  const mode = sp.get('mode') === 'lost' ? 'lost' : 'new';
  const queries = (sp.get('queries') ?? '').split('|').map((q) => q.trim()).filter(Boolean).slice(0, SEEN_MAX);
  if (!queries.length) return { mode, seen: {} as Record<string, string | null> };
  const period = resolvePeriod(sp);
  const { params } = parseFilters(sp);
  const [date_from, date_to] = mode === 'new' ? [period.date_from, period.date_to] : [period.prev_date_from, period.prev_date_to];
  const entries = await Promise.all(queries.map(async (q) => {
    const rows = await read<{ bucket: string; impressions: number }>('gsc_timeseries_facts', {
      workspace_id: ids.workspaceId, site_url: ids.siteUrl, date_from, date_to, granularity: 'day',
      ...params, ...seg.params, query_eq: q,
    });
    const days = rows.filter((r) => Number(r.impressions) > 0).map((r) => String(r.bucket).slice(0, 10)).sort();
    return [q, (mode === 'new' ? days[0] : days[days.length - 1]) ?? null] as const;
  }));
  return { mode, seen: Object.fromEntries(entries) };
}

// Google Analytics

export interface GaIds { workspaceId: string; propertyId: string }
type GaKpiRow = { period: string } & Record<'sessions' | 'users' | 'new_users' | 'views' | 'conversions' | 'revenue' | 'avg_session_duration' | 'engagement_rate' | 'conversion_rate', number>;
const GA_KPIS = ['sessions', 'users', 'new_users', 'views', 'conversions', 'revenue', 'avg_session_duration', 'engagement_rate', 'conversion_rate'] as const;

export async function gaKpis(ids: GaIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const { params, crossFilterActive } = parseGaFilters(sp);
  const rows = await read<GaKpiRow>(crossFilterActive ? 'ga_kpis_facts' : 'ga_kpis_totals', {
    workspace_id: ids.workspaceId, property_id: ids.propertyId, ...period, ...(crossFilterActive ? params : {}),
  });
  const cur = current(rows);
  const prev = previous(rows);
  return {
    period: { date_from: period.date_from, date_to: period.date_to },
    kpis: Object.fromEntries(GA_KPIS.map((k) => [k, metric(cur?.[k], prev?.[k])])) as KpiMap,
  };
}

export async function gaSeries(ids: GaIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const granularity = granularityOf(sp);
  const { params, crossFilterActive } = parseGaFilters(sp);
  const series = await read<Record<string, unknown>>(crossFilterActive ? 'ga_timeseries_facts' : 'ga_timeseries_totals', {
    workspace_id: ids.workspaceId, property_id: ids.propertyId,
    date_from: period.date_from, date_to: period.date_to, granularity,
    ...(crossFilterActive ? params : {}),
  });
  return { series, granularity };
}

const GA_DIMENSIONS = new Set(['page', 'source', 'medium', 'channel', 'country', 'device']);
const GA_SORT = new Set(['sessions', 'users', 'views', 'conversions', 'revenue']);

export async function gaDimension(ids: GaIds, sp: URLSearchParams, read: PipeReader) {
  const dimension = sp.get('dimension') ?? 'page';
  if (!GA_DIMENSIONS.has(dimension)) return { error: 'invalid dimension', status: 400 } as Invalid;
  const sortMetric = sp.get('sort_metric') ?? 'sessions';
  const { limit, offset } = pageParams(sp);
  const { params, crossFilterActive } = parseGaFilters(sp);
  const rows = await read<{ total_rows?: number } & Record<string, unknown>>(crossFilterActive ? 'ga_dimension_facts' : 'ga_dimension_breakdown', {
    workspace_id: ids.workspaceId, property_id: ids.propertyId, ...resolvePeriod(sp),
    dimension,
    sort_metric: GA_SORT.has(sortMetric) ? sortMetric : 'sessions',
    sort_dir: sp.get('sort_dir') === 'asc' ? 'asc' : 'desc',
    limit, offset,
    ...(crossFilterActive ? params : {}),
  });
  return { dimension, ...withoutTotal(rows), limit, offset };
}

export async function gaEvents(ids: GaIds, sp: URLSearchParams, read: PipeReader) {
  const { limit, offset } = pageParams(sp);
  const { params } = parseGaFilters(sp);
  const rows = await read<{ total_rows?: number } & Record<string, unknown>>('ga_events', {
    workspace_id: ids.workspaceId, property_id: ids.propertyId, ...resolvePeriod(sp),
    ...(sp.get('key_only') === 'true' ? { key_only: 'true' } : {}),
    sort_dir: sp.get('sort_dir') === 'asc' ? 'asc' : 'desc', limit, offset,
    ...params,
  });
  return { ...withoutTotal(rows), limit, offset };
}

// Search Console + Analytics

export interface CombinedIds { workspaceId: string; siteUrl: string | null; propertyId: string | null }

/** The combined filter set split per platform: channel/source are GA-only, GSC has no such dimension. */
function combinedFilters(sp: URLSearchParams) {
  const { country, device, channel, pageContains, sourceIn, sourceEq, sourceContains } = parseCombinedFilters(sp);
  const gsc: PipeParams = { ...(country.length ? { country } : {}), ...(device.length ? { device } : {}), ...(pageContains ? { page_contains: pageContains } : {}) };
  const ga: PipeParams = {
    ...gsc,
    ...(channel.length ? { channel } : {}), ...(sourceIn.length ? { source_in: sourceIn } : {}),
    ...(sourceEq ? { source_eq: sourceEq } : {}), ...(sourceContains ? { source_contains: sourceContains } : {}),
  };
  return {
    gsc,
    ga,
    // GSC totals are the accurate (un-anonymised) headline; only a page filter needs the facts cube.
    gscUseFacts: !!pageContains,
    // GA totals (the date-only breakdown) cannot filter at all, so any filter forces the cube.
    gaUseFacts: Object.keys(ga).length > 0,
  };
}

export async function combinedKpis(ids: CombinedIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const f = combinedFilters(sp);
  const base = { workspace_id: ids.workspaceId, ...period };
  const [gscRows, gaRows] = await Promise.all([
    ids.siteUrl ? read<GscKpiRow>(f.gscUseFacts ? 'gsc_kpis_facts' : 'gsc_kpis_totals', { ...base, site_url: ids.siteUrl, ...f.gsc }) : Promise.resolve([] as GscKpiRow[]),
    ids.propertyId ? read<GaKpiRow>(f.gaUseFacts ? 'ga_kpis_facts' : 'ga_kpis_totals', { ...base, property_id: ids.propertyId, ...f.ga }) : Promise.resolve([] as GaKpiRow[]),
  ]);
  const gC = current(gscRows); const gP = previous(gscRows);
  const aC = current(gaRows); const aP = previous(gaRows);
  return {
    period: { date_from: period.date_from, date_to: period.date_to },
    gsc: ids.siteUrl ? {
      clicks: metric(gC?.clicks, gP?.clicks), impressions: metric(gC?.impressions, gP?.impressions),
      ctr: metric(gC?.ctr, gP?.ctr), position: positionMetric(gC?.position, gP?.position),
    } as KpiMap : null,
    ga: ids.propertyId ? Object.fromEntries(
      (['sessions', 'users', 'views', 'conversions', 'revenue', 'avg_session_duration', 'engagement_rate', 'conversion_rate'] as const)
        .map((k) => [k, metric(aC?.[k], aP?.[k])]),
    ) as KpiMap : null,
  };
}

/** One bucket of a GSC or GA timeseries pipe; each pipe fills its own metrics. */
type SeriesRow = { bucket: string } & Record<string, unknown>;

export async function combinedSeries(ids: CombinedIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const granularity = granularityOf(sp);
  const f = combinedFilters(sp);
  const base = { workspace_id: ids.workspaceId, date_from: period.date_from, date_to: period.date_to, granularity };
  const [gsc, ga] = await Promise.all([
    ids.siteUrl ? read<SeriesRow>(f.gscUseFacts ? 'gsc_timeseries_facts' : 'gsc_timeseries_totals', { ...base, site_url: ids.siteUrl, ...f.gsc }) : Promise.resolve([]),
    ids.propertyId ? read<SeriesRow>(f.gaUseFacts ? 'ga_timeseries_facts' : 'ga_timeseries_totals', { ...base, property_id: ids.propertyId, ...f.ga }) : Promise.resolve([]),
  ]);
  // Merge both platforms' series by bucket.
  const byBucket = new Map<string, Record<string, unknown>>();
  for (const r of gsc) byBucket.set(r.bucket, { bucket: r.bucket, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });
  for (const r of ga) {
    const e = byBucket.get(r.bucket) ?? { bucket: r.bucket };
    Object.assign(e, { sessions: r.sessions, users: r.users, views: r.views, conversions: r.conversions, revenue: r.revenue });
    byBucket.set(r.bucket, e);
  }
  const series = [...byBucket.values()].sort((a, b) => (String(a.bucket) < String(b.bucket) ? -1 : 1));
  return { series, granularity };
}

const COMBINED_DIMENSIONS = new Set(['page', 'country', 'device']); // shared dims only
const COMBINED_SORT = new Set(['clicks', 'impressions', 'ctr', 'position', 'sessions', 'users', 'views', 'conversions', 'revenue']);
/** Empty half of a combined row, so a one-platform workspace still gets the full column set (as dashes). */
const GSC_NULLS = { clicks: null, impressions: null, ctr: null, position: null, clicks_change: null, impressions_change: null, ctr_change: null, position_change: null };
const GA_NULLS = { sessions: null, users: null, views: null, conversions: null, revenue: null, sessions_change: null, users_change: null, conversions_change: null, revenue_change: null };

export async function combinedDimension(ids: CombinedIds, sp: URLSearchParams, read: PipeReader) {
  if (!ids.siteUrl && !ids.propertyId) return { error: 'Connect Search Console or Google Analytics to see this table', status: 404 } as Invalid;
  const dimension = sp.get('dimension') ?? 'page';
  if (!COMBINED_DIMENSIONS.has(dimension)) return { error: 'invalid dimension', status: 400 } as Invalid;
  const sortMetric = sp.get('sort_metric') ?? 'clicks';
  const sortDir = sp.get('sort_dir') === 'asc' ? 'asc' : (sortMetric === 'position' ? 'asc' : 'desc');
  const { limit, offset } = pageParams(sp);
  const period = resolvePeriod(sp);
  const f = combinedFilters(sp);

  // Only one platform connected: the combined pipe needs both a site_url and a property_id, so fall back to
  // that platform's own dimension pipe and pad the other half with nulls. Without this the aggregated view's
  // table 404s on a GSC-only (or GA-only) workspace while the cards and chart happily show their one source.
  if (!ids.siteUrl || !ids.propertyId) {
    const gscOnly = !!ids.siteUrl;
    const fallbackSort = gscOnly
      ? (['clicks', 'impressions', 'ctr', 'position'].includes(sortMetric) ? sortMetric : 'clicks')
      : (['sessions', 'users', 'views', 'conversions', 'revenue'].includes(sortMetric) ? sortMetric : 'sessions');
    const rows = await read<{ total_rows?: number } & Record<string, unknown>>(
      gscOnly ? 'gsc_dimension' : f.gaUseFacts ? 'ga_dimension_facts' : 'ga_dimension_breakdown',
      {
        workspace_id: ids.workspaceId,
        ...(gscOnly ? { site_url: ids.siteUrl, trend: 'highest' } : { property_id: ids.propertyId }),
        ...period, dimension, sort_metric: fallbackSort, sort_dir: sortDir, limit, offset,
        // GA4 keeps exact breakdowns and a sliceable cube; only the cube can be filtered.
        ...(gscOnly ? f.gsc : f.gaUseFacts ? f.ga : {}),
      },
    );
    const { total, rows: cleaned } = withoutTotal(rows);
    return { dimension, rows: cleaned.map((r) => ({ ...(gscOnly ? GA_NULLS : GSC_NULLS), ...r })), total, limit, offset };
  }

  const rows = await read<{ total_rows?: number } & Record<string, unknown>>('combined_dimension', {
    workspace_id: ids.workspaceId, site_url: ids.siteUrl, property_id: ids.propertyId,
    ...period, dimension,
    sort_metric: COMBINED_SORT.has(sortMetric) ? sortMetric : 'clicks',
    sort_dir: sortDir, limit, offset,
    ...f.ga,
  });
  return { dimension, ...withoutTotal(rows), limit, offset };
}

// Bing

export interface BingIds { workspaceId: string; siteUrl: string }

export async function bingKpis(ids: BingIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const rows = await read<{ period: string } & Record<'clicks' | 'impressions' | 'ctr' | 'position', number>>('bing_kpis_totals', {
    workspace_id: ids.workspaceId, site_url: ids.siteUrl,
    date_from: period.date_from, date_to: period.date_to, prev_date_from: period.prev_date_from,
  });
  const cur = current(rows);
  const prev = previous(rows);
  // Percent, and position inverted, exactly like the Search Console cards.
  return {
    kpis: {
      clicks: metric(cur?.clicks, prev?.clicks),
      impressions: metric(cur?.impressions, prev?.impressions),
      ctr: metric(cur?.ctr, prev?.ctr),
      position: positionMetric(cur?.position, prev?.position),
    } as KpiMap,
  };
}

export async function bingSeries(ids: BingIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const series = await read<Record<string, unknown>>('bing_timeseries_totals', {
    workspace_id: ids.workspaceId, site_url: ids.siteUrl,
    date_from: period.date_from, date_to: period.date_to, granularity: sp.get('granularity') ?? 'day',
  });
  return { series };
}

const TEXT_OPS = ['contains', 'not_contains', 'eq', 'not_eq'] as const;

/**
 * The filter bar's text filters that a Bing table can honour. Bing reports keyword and page stats
 * separately, so a keyword filter narrows the keyword table and a page filter the page table; each
 * table reports the filters it could not apply.
 */
export function bingTextFilters(sp: URLSearchParams, dim: 'query' | 'page') {
  const params: Record<string, string> = {};
  const ignored: string[] = [];
  for (const field of ['query', 'page'] as const) {
    for (const op of TEXT_OPS) {
      const v = sp.get(`${field}_${op}`);
      if (!v) continue;
      if (field === dim) params[`text_${op}`] = v;
      else if (!ignored.includes(field)) ignored.push(field);
    }
  }
  return { params, ignored };
}

export async function bingDimension(ids: BingIds, sp: URLSearchParams, read: PipeReader) {
  const period = resolvePeriod(sp);
  const dim = sp.get('dim') === 'page' ? 'page' : 'query';
  const { params, ignored } = bingTextFilters(sp, dim);
  type Row = { dim: string; clicks: number; impressions: number; ctr: number; position: number };
  const base = { workspace_id: ids.workspaceId, site_url: ids.siteUrl, dim, limit: 200, ...params };
  // Bing's pipe has no previous period of its own, so read the one before and join here: the same
  // % changes the other platforms report (position positive = moved up).
  const [rows, prevRows] = await Promise.all([
    read<Row>('bing_dimension', { ...base, date_from: period.date_from, date_to: period.date_to }),
    read<Row>('bing_dimension', { ...base, date_from: period.prev_date_from, date_to: period.prev_date_to }),
  ]);
  const prev = new Map(prevRows.map((r) => [r.dim, r]));
  const pos = (c: number, p: number) => (p > 0 && c > 0 ? Math.round((1000 * (p - c)) / p) / 10 : null);
  return {
    dim,
    // The row carries its key under the dimension's name, as the table reads it.
    rows: rows.map(({ dim: key, ...r }) => {
      const p = prev.get(key);
      return {
        [dim]: key, ...r,
        clicks_change: p ? pctChange(r.clicks, p.clicks) : null,
        impressions_change: p ? pctChange(r.impressions, p.impressions) : null,
        ctr_change: p ? pctChange(r.ctr, p.ctr) : null,
        position_change: p ? pos(r.position, p.position) : null,
      };
    }),
    ignored,
  };
}
