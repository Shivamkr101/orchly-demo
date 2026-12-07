'use client'

import { useQuery, type QueryClient } from '@tanstack/react-query'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { DEFAULT_DIMENSION_VIEW, filtersToParams, gscDimensionQuery, gscGroupQuery, gscSettingsQuery, organicStatusKey, type GscFilters, type OrganicStatus } from '../gsc/useGscData'
import { getJson } from '@/lib/http'
import { keepPreviousIf, qs, useNotGated } from '../shared/queries'
import type { Platform, MetricKey } from './metrics'

// Filters for the organic report: the GSC filter set + optional GA-only filters (source / channel).
export interface OrganicFilters extends GscFilters { source?: string[]; sourceContains?: string; channel?: string[] }

export type KpiMap = Partial<Record<MetricKey, { value: number; prev: number; change: number | null }>>
export interface OrganicSeriesPoint { bucket: string; [metric: string]: number | string | null }

function buildParams(filters: OrganicFilters): Record<string, string> {
  return {
    ...filtersToParams(filters),
    ...(filters.source && filters.source.length ? { source_in: filters.source.join(',') } : {}),
    ...(filters.sourceContains ? { source_contains: filters.sourceContains } : {}),
    ...(filters.channel && filters.channel.length ? { channel: filters.channel.join(',') } : {}),
  }
}

const ENDPOINT = {
  gsc: { kpis: '/api/organic/gsc/kpis', timeseries: '/api/organic/gsc/timeseries' },
  ga4: { kpis: '/api/analytics/ga/kpis', timeseries: '/api/analytics/ga/timeseries' },
  both: { kpis: '/api/organic/combined/kpis', timeseries: '/api/organic/combined/timeseries' },
  bing: { kpis: '/api/organic/bing/kpis', timeseries: '/api/organic/bing/timeseries' },
} as const

/** Previous answer stays on screen (dimmed) through a filter change, never across a platform switch. */
const samePlatform = (platform: Platform) => keepPreviousIf((k) => k[1] === platform)

/** Headline KPIs for the chart cards, normalized to a flat metric→{value,prev,change} map. */
export function organicKpisQuery(platform: Platform, workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  const params = buildParams(filters)
  return {
    queryKey: ['organic-kpis', platform, workspaceSlug, params, sampleMode] as const,
    queryFn: async (): Promise<KpiMap> => {
      if (sampleMode) return sample('organic.kpis', platform)
      const raw = await getJson<{ kpis?: KpiMap; gsc?: KpiMap | null; ga?: KpiMap | null }>(`${ENDPOINT[platform].kpis}?${qs(workspaceSlug, params)}`)
      if (platform === 'both') return { ...(raw.gsc ?? {}), ...(raw.ga ?? {}) }
      return raw.kpis ?? {}
    },
  }
}
export function useOrganicKpis(platform: Platform, workspaceSlug: string, filters: OrganicFilters) {
  const sampleMode = useSampleMode()
  const q = organicKpisQuery(platform, workspaceSlug, filters, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<KpiMap>({ ...q, enabled: notGated && !!workspaceSlug, placeholderData: samePlatform(platform) })
}

type Granularity = 'day' | 'week' | 'month'

/** Time-series for the chart; each row carries whatever metrics the platform(s) provide. */
function organicTimeseriesQuery(platform: Platform, workspaceSlug: string, filters: OrganicFilters, granularity: Granularity, sampleMode: boolean) {
  const params = { ...buildParams(filters), granularity }
  return {
    queryKey: ['organic-timeseries', platform, workspaceSlug, params, sampleMode] as const,
    queryFn: (): Promise<{ series: OrganicSeriesPoint[]; granularity: string }> => (sampleMode
      ? sample('organic.timeseries', platform, granularity)
      : getJson(`${ENDPOINT[platform].timeseries}?${qs(workspaceSlug, params)}`)),
  }
}
export function useOrganicTimeseries(platform: Platform, workspaceSlug: string, filters: OrganicFilters, granularity: Granularity) {
  const sampleMode = useSampleMode()
  const q = organicTimeseriesQuery(platform, workspaceSlug, filters, granularity, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<{ series: OrganicSeriesPoint[]; granularity: string }>({
    ...q,
    enabled: notGated && !!workspaceSlug,
    placeholderData: samePlatform(platform),
  })
}

export interface GaDimRow {
  dim: string; sessions: number; users: number; views: number; conversions: number; revenue: number
  sessions_change: number | null; users_change: number | null; views_change: number | null; conversions_change: number | null; revenue_change: number | null
}
/** How the GA4 tables first open (GA sorts by sessions, not clicks). Shared with the prefetch. */
export const DEFAULT_GA_DIMENSION_VIEW = { sortMetric: 'sessions', sortDir: 'desc' as const, page: 0, pageSize: 25 }
export const DEFAULT_GA_EVENTS_VIEW = { keyOnly: false, page: 0, pageSize: 25 }

/** Keep the previous rows only for the same dimension: never keywords under a Pages header. */
const sameDimension = (dimension: string) => keepPreviousIf((k) => (k[2] as { dimension?: string; dim?: string })?.dimension === dimension || (k[2] as { dim?: string })?.dim === dimension)

type TableOpts = { dimension: string; sortMetric: string; sortDir: 'asc' | 'desc'; page: number; pageSize: number }

/** A card's read as [route path, its query string without the workspace], for the overview to answer
    in the same request (lib/organic/widgets). */
type WidgetReq = [path: string, params: Record<string, string>]

function gaDimensionQuery(workspaceSlug: string, filters: OrganicFilters, opts: TableOpts, sampleMode: boolean) {
  const params = { ...buildParams(filters), dimension: opts.dimension, sort_metric: opts.sortMetric, sort_dir: opts.sortDir, limit: String(opts.pageSize), offset: String(opts.page * opts.pageSize) }
  return {
    queryKey: ['ga-dimension', workspaceSlug, params, sampleMode] as const,
    req: ['/api/analytics/ga/dimension', params] as WidgetReq,
    queryFn: (): Promise<{ dimension: string; rows: GaDimRow[]; total: number }> => (sampleMode ? sample('organic.gaDimension', opts) : getJson(`/api/analytics/ga/dimension?${qs(workspaceSlug, params)}`)),
  }
}
export function useGaDimension(workspaceSlug: string, filters: OrganicFilters, opts: TableOpts) {
  const sampleMode = useSampleMode()
  const q = gaDimensionQuery(workspaceSlug, filters, opts, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<{ dimension: string; rows: GaDimRow[]; total: number }>({ ...q, enabled: notGated && !!workspaceSlug, placeholderData: sameDimension(opts.dimension) })
}

export interface CombinedRow {
  dim: string
  clicks: number | null; impressions: number | null; ctr: number | null; position: number | null
  sessions: number | null; users: number | null; views: number | null; conversions: number | null; revenue: number | null
  clicks_change: number | null; impressions_change: number | null; ctr_change: number | null; position_change: number | null
  sessions_change: number | null; users_change: number | null; conversions_change: number | null; revenue_change: number | null
}
function combinedDimensionQuery(workspaceSlug: string, filters: OrganicFilters, opts: TableOpts, sampleMode: boolean) {
  const params = { ...buildParams(filters), dimension: opts.dimension, sort_metric: opts.sortMetric, sort_dir: opts.sortDir, limit: String(opts.pageSize), offset: String(opts.page * opts.pageSize) }
  return {
    queryKey: ['combined-dimension', workspaceSlug, params, sampleMode] as const,
    req: ['/api/organic/combined/dimension', params] as WidgetReq,
    queryFn: (): Promise<{ dimension: string; rows: CombinedRow[]; total: number }> => (sampleMode ? sample('organic.combinedDimension', opts) : getJson(`/api/organic/combined/dimension?${qs(workspaceSlug, params)}`)),
  }
}
export function useCombinedDimension(workspaceSlug: string, filters: OrganicFilters, opts: TableOpts) {
  const sampleMode = useSampleMode()
  const q = combinedDimensionQuery(workspaceSlug, filters, opts, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<{ dimension: string; rows: CombinedRow[]; total: number }>({ ...q, enabled: notGated && !!workspaceSlug, placeholderData: sameDimension(opts.dimension) })
}

// Group by Content Group (page-based) for GA4 and combined; clusters (keyword-based) stay GSC-only.
export interface GaGroupRow {
  id: string; name: string
  sessions: number; users: number; views: number; conversions: number; revenue: number
  sessions_change: number | null; users_change: number | null; views_change: number | null; conversions_change: number | null; revenue_change: number | null
}
function gaGroupQuery(workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  const params = buildParams(filters)
  return {
    queryKey: ['ga-group', workspaceSlug, params, sampleMode] as const,
    req: ['/api/analytics/ga/group', params] as WidgetReq,
    queryFn: (): Promise<{ by: string; rows: GaGroupRow[] }> => (sampleMode ? sample('organic.gaGroup') : getJson(`/api/analytics/ga/group?${qs(workspaceSlug, params)}`)),
  }
}
export function useGaGroup(workspaceSlug: string, filters: OrganicFilters) {
  const sampleMode = useSampleMode()
  const q = gaGroupQuery(workspaceSlug, filters, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<{ by: string; rows: GaGroupRow[] }>({ ...q, enabled: notGated && !!workspaceSlug, placeholderData: keepPreviousIf(() => true) })
}

export interface CombinedGroupRow {
  id: string; name: string
  clicks: number | null; impressions: number | null; ctr: number | null; position: number | null
  sessions: number | null; users: number | null; conversions: number | null; revenue: number | null
  clicks_change: number | null; impressions_change: number | null; ctr_change: number | null; position_change: number | null
  sessions_change: number | null; users_change: number | null; conversions_change: number | null; revenue_change: number | null
}
function combinedGroupQuery(workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  const params = buildParams(filters)
  return {
    queryKey: ['combined-group', workspaceSlug, params, sampleMode] as const,
    req: ['/api/organic/combined/group', params] as WidgetReq,
    queryFn: (): Promise<{ rows: CombinedGroupRow[] }> => (sampleMode ? sample('organic.combinedGroup') : getJson(`/api/organic/combined/group?${qs(workspaceSlug, params)}`)),
  }
}
export function useCombinedGroup(workspaceSlug: string, filters: OrganicFilters) {
  const sampleMode = useSampleMode()
  const q = combinedGroupQuery(workspaceSlug, filters, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<{ rows: CombinedGroupRow[] }>({ ...q, enabled: notGated && !!workspaceSlug, placeholderData: keepPreviousIf(() => true) })
}

// Bing per-dimension table (query | page). Bing has no country/device, so just these two.
export interface BingDimRow {
  query?: string; page?: string
  clicks: number; impressions: number; ctr: number; position: number
  clicks_change?: number | null; impressions_change?: number | null; ctr_change?: number | null; position_change?: number | null
}
/** `ignored`: the filter bar's filters this table could not apply (Bing reports keywords and pages apart). */
export interface BingDimensionResponse { dim: string; rows: BingDimRow[]; ignored?: string[] }
function bingDimensionQuery(workspaceSlug: string, filters: OrganicFilters, opts: { dim: 'query' | 'page' }, sampleMode: boolean) {
  const params = { ...buildParams(filters), dim: opts.dim }
  return {
    queryKey: ['bing-dimension', workspaceSlug, params, sampleMode] as const,
    req: ['/api/organic/bing/dimension', params] as WidgetReq,
    queryFn: (): Promise<BingDimensionResponse> => (sampleMode
      ? sample('organic.bingDimension', opts.dim)
      : getJson(`/api/organic/bing/dimension?${qs(workspaceSlug, params)}`)),
  }
}
export function useBingDimension(workspaceSlug: string, filters: OrganicFilters, opts: { dim: 'query' | 'page' }) {
  const sampleMode = useSampleMode()
  const q = bingDimensionQuery(workspaceSlug, filters, opts, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<BingDimensionResponse>({ ...q, enabled: notGated && !!workspaceSlug, placeholderData: sameDimension(opts.dim) })
}

export interface GaEventRow { dim: string; event_count: number; event_value: number; revenue: number; is_key_event: number; event_count_change: number | null }
function gaEventsQuery(workspaceSlug: string, filters: OrganicFilters, opts: { keyOnly: boolean; page: number; pageSize: number }, sampleMode: boolean) {
  const params = { ...buildParams(filters), ...(opts.keyOnly ? { key_only: 'true' } : {}), limit: String(opts.pageSize), offset: String(opts.page * opts.pageSize) }
  return {
    queryKey: ['ga-events', workspaceSlug, params, sampleMode] as const,
    req: ['/api/analytics/ga/events', params] as WidgetReq,
    queryFn: (): Promise<{ rows: GaEventRow[]; total: number }> => (sampleMode ? sample('organic.gaEvents', opts.keyOnly) : getJson(`/api/analytics/ga/events?${qs(workspaceSlug, params)}`)),
  }
}
export function useGaEvents(workspaceSlug: string, filters: OrganicFilters, opts: { keyOnly: boolean; page: number; pageSize: number }) {
  const sampleMode = useSampleMode()
  const q = gaEventsQuery(workspaceSlug, filters, opts, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<{ rows: GaEventRow[]; total: number }>({
    ...q,
    enabled: notGated && !!workspaceSlug,
    placeholderData: keepPreviousIf(() => true),
  })
}

// The first screen in one request

/** The query each platform's first table asks for, at its default view. Mirrors firstTableParams on the server. */
function firstTableQuery(platform: Platform, workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  if (platform === 'gsc') return gscDimensionQuery(workspaceSlug, filters, { dimension: 'query', ...DEFAULT_DIMENSION_VIEW }, sampleMode)
  if (platform === 'ga4') return gaDimensionQuery(workspaceSlug, filters, { dimension: 'page', ...DEFAULT_GA_DIMENSION_VIEW }, sampleMode)
  if (platform === 'both') return combinedDimensionQuery(workspaceSlug, filters, { dimension: 'page', ...DEFAULT_DIMENSION_VIEW }, sampleMode)
  return bingDimensionQuery(workspaceSlug, filters, { dim: 'query' }, sampleMode)
}

/**
 * The card grid's reads at their default views, the same queries the cards make (overview/OverviewCards).
 * The overview answers them in its own request and seeds each card's cache. A card that changes its
 * view (Growing, a different page) asks its route as before. Keep in step with the cards: a read
 * listed here that no card makes only costs a little; a card missing here just asks for itself.
 */
function overviewWidgetQueries(platform: Platform, workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  const gsc = (dimension: string) => gscDimensionQuery(workspaceSlug, filters, { dimension, ...DEFAULT_DIMENSION_VIEW }, sampleMode)
  const ga = (dimension: string) => gaDimensionQuery(workspaceSlug, filters, { dimension, ...DEFAULT_GA_DIMENSION_VIEW }, sampleMode)
  const combined = (dimension: string) => combinedDimensionQuery(workspaceSlug, filters, { dimension, ...DEFAULT_DIMENSION_VIEW }, sampleMode)
  if (platform === 'gsc') return [
    gsc('query'), gsc('page'), gsc('country'), gsc('device'),
    // New rankings: the 100 keywords whose impressions grew most.
    gscDimensionQuery(workspaceSlug, filters, { dimension: 'query', sortMetric: 'impressions', sortDir: 'desc', page: 0, pageSize: 100, trend: 'growing' }, sampleMode),
    gscGroupQuery(workspaceSlug, filters, 'cluster', sampleMode), gscGroupQuery(workspaceSlug, filters, 'group', sampleMode),
  ]
  if (platform === 'bing') return [bingDimensionQuery(workspaceSlug, filters, { dim: 'query' }, sampleMode), bingDimensionQuery(workspaceSlug, filters, { dim: 'page' }, sampleMode)]
  if (platform === 'ga4') return [
    ga('source'), ga('channel'), ga('page'), ga('device'), ga('country'),
    gaEventsQuery(workspaceSlug, filters, DEFAULT_GA_EVENTS_VIEW, sampleMode), gaGroupQuery(workspaceSlug, filters, sampleMode),
  ]
  return [
    combined('page'), combined('country'), combined('device'), ga('source'), ga('channel'),
    combinedGroupQuery(workspaceSlug, filters, sampleMode),
  ]
}

/** The Branded card's cache key: the page's other filters, and the brand terms the split was read with. */
export const brandTermsKey = (terms: { term: string }[]) => terms.map((t) => t.term.toLowerCase()).sort().join('|')
export function brandSplitKey(workspaceSlug: string, filters: GscFilters, termsKey: string, sampleMode: boolean) {
  return ['brand-split', workspaceSlug, filtersToParams({ ...filters, brandedMode: 'all' }), termsKey, sampleMode] as const
}

/** The widget query keys the overview fills: the KPI cards, the daily chart, the first table and the cards. */
export function overviewSeededKeys(platform: Platform, workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  return [
    organicKpisQuery(platform, workspaceSlug, filters, sampleMode).queryKey,
    organicTimeseriesQuery(platform, workspaceSlug, filters, 'day', sampleMode).queryKey,
    firstTableQuery(platform, workspaceSlug, filters, sampleMode).queryKey,
    ...overviewWidgetQueries(platform, workspaceSlug, filters, sampleMode).map((q) => q.queryKey),
    ...(platform === 'gsc' || platform === 'both' ? [gscSettingsQuery(workspaceSlug, sampleMode).queryKey] : []),
  ]
}

export interface OverviewResponse {
  platform: Platform
  status: OrganicStatus
  data: { kpis: KpiMap; series: { series: OrganicSeriesPoint[]; granularity?: string }; table: unknown } | null
  /** The cards' answers, in the order overviewWidgetQueries listed them. */
  widgets?: (unknown | null)[]
  /** Search Console's segment settings and brand split, where those cards show. */
  settings?: { branded: { id: string; term: string }[]; clusters: unknown[]; groups: unknown[]; brandedSuggestions: string[] } | null
  brandSplit?: unknown
  error?: string
}

/**
 * /api/organic/overview for one platform and filter set: status, KPI cards, daily chart and first table
 * in one request. Its answer is written into the widgets' own query caches (and the status cache), so
 * they render from it; OverviewGate holds them back meanwhile so nothing is asked twice. Sample answers
 * have no overview: it returns the sample status and the widgets ask for their own samples.
 */
export function organicOverviewQuery(qc: QueryClient, platform: Platform, workspaceSlug: string, filters: OrganicFilters, sampleMode: boolean) {
  const params = buildParams(filters)
  return {
    queryKey: ['organic-overview', workspaceSlug, platform, params, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<OverviewResponse> => {
      if (sampleMode) {
        const status = await sample<OrganicStatus>('organic.status')
        qc.setQueryData(organicStatusKey(workspaceSlug, true), status)
        return { platform, status, data: null }
      }
      const cards = overviewWidgetQueries(platform, workspaceSlug, filters, false)
      const w = JSON.stringify(cards.map((c) => c.req))
      const body = await getJson<OverviewResponse>(`/api/organic/overview?${qs(workspaceSlug, { platform, ...params, w })}`, { fresh: true, signal })
      qc.setQueryData(organicStatusKey(workspaceSlug, false), body.status)
      if (body.data) {
        const [kpiKey, seriesKey, tableKey] = overviewSeededKeys(platform, workspaceSlug, filters, false)
        qc.setQueryData(kpiKey, body.data.kpis)
        qc.setQueryData(seriesKey, body.data.series)
        qc.setQueryData(tableKey, body.data.table)
      }
      // Each card's answer under its own key; a null one is left for the card to ask itself.
      cards.forEach((c, i) => { const v = body.widgets?.[i]; if (v != null) qc.setQueryData(c.queryKey, v) })
      if (body.settings) {
        qc.setQueryData(gscSettingsQuery(workspaceSlug, false).queryKey, body.settings)
        if (body.brandSplit && body.settings.branded.length) qc.setQueryData(brandSplitKey(workspaceSlug, filters, brandTermsKey(body.settings.branded), false), body.brandSplit)
      }
      return body
    },
  }
}
