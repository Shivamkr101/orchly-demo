'use client'

import { quickWords } from '../shared/quickFilters'
import { useQuery } from '@tanstack/react-query'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { getJson } from '@/lib/http'
import { keepPreviousIf, qs, useNotGated } from '../shared/queries'
import type { OrganicSettings } from '../overview/segments'

// Shared filter model (drives KPIs + chart + every tab)
type TextField = 'query' | 'page'
export type TextOp = 'contains' | 'not_contains' | 'eq' | 'not_eq'
export interface TextFilter { field: TextField; op: TextOp; value: string }

export type BrandedMode = 'all' | 'branded' | 'non_branded'

export interface GscFilters {
  range: string                         // DateRangePicker value: '7d'|'14d'|'30d'|'90d'|'today'|'thisMonth'|'lastMonth'|'custom'
  customRange?: { from: string; to: string } // explicit dates (set for custom + month/today presets)
  country: string[]
  device: string[]
  text: TextFilter[]
  // segments (resolved server-side from Postgres definitions)
  brandedMode: BrandedMode
  clusterId?: string
  groupId?: string
  /** Ticked quick filters (shared/quickFilters keys); a keyword in any of them stays. */
  quick?: string[]
}

export const DEFAULT_FILTERS: GscFilters = {
  range: '30d',
  country: [],
  device: [],
  text: [],
  brandedMode: 'all',
}

/** Serialize filters → query string params shared by all endpoints. */
export function filtersToParams(f: GscFilters): Record<string, string> {
  const p: Record<string, string> = {}
  // Explicit dates win (custom + today/thisMonth/lastMonth); else a clean Nd/Nm range the server lags.
  if (f.customRange?.from && f.customRange?.to) { p.date_from = f.customRange.from; p.date_to = f.customRange.to }
  else p.range = f.range
  if (f.country.length) p.country = f.country.join(',')
  if (f.device.length) p.device = f.device.join(',')
  for (const t of f.text) if (t.value.trim()) p[`${t.field}_${t.op}`] = t.value.trim()
  if (f.brandedMode !== 'all') p.branded = f.brandedMode
  if (f.clusterId) p.cluster_id = f.clusterId
  if (f.groupId) p.group_id = f.groupId
  const words = quickWords(f.quick)
  if (words.length) p.kw_any = words.join('|')
  return p
}

/** The Settings sub-tab's payload (branded terms, clusters, groups). */
export function gscSettingsQuery(workspaceSlug: string, sampleMode: boolean) {
  return {
    queryKey: ['gsc-settings', workspaceSlug, sampleMode] as const,
    queryFn: (): Promise<OrganicSettings> => (sampleMode
      ? sample('organic.settings')
      : getJson(`/api/organic/gsc/settings?workspace=${encodeURIComponent(workspaceSlug)}`, { fresh: true })),
  }
}

type SyncState = 'not_connected' | 'syncing' | 'broken' | 'stale' | 'live'
export interface SourceSync {
  state: SyncState
  lastSyncedAt: string | null
  /** One sentence for the customer; null when there is nothing worth saying. */
  message: string | null
  needsReconnect: boolean
}
export interface OrganicStatus {
  gsc: boolean
  ga4: boolean
  bing?: boolean
  /** Per-source state. Absent on older cached responses, hence every read below is optional. */
  state?: { gsc?: SourceSync; ga4?: SourceSync; bing?: SourceSync }
  /** Connected, but the first pull has not finished. Absent on older cached responses. */
  syncing?: { gsc?: boolean; ga4?: boolean; bing?: boolean }
  syncError?: { gsc?: string | null; ga4?: string | null; bing?: string | null }
}
export const organicStatusKey = (workspaceSlug: string, sampleMode: boolean) => ['organic-status', workspaceSlug, sampleMode] as const

/**
 * Connection gate for the Organic pages: decides the Connect empty state vs skeleton then data. The
 * dashboard gets the same answer inside /api/organic/overview and fills this cache from it, so it
 * passes enabled=false and only reads; the Indexing tab fetches it.
 */
export function useOrganicStatus(workspaceSlug: string, enabled = true) {
  const sampleMode = useSampleMode()
  return useQuery<OrganicStatus>({
    queryKey: organicStatusKey(workspaceSlug, sampleMode),
    queryFn: () => (sampleMode
      ? sample<OrganicStatus>('organic.status')
      : getJson(`/api/organic/status?workspace=${encodeURIComponent(workspaceSlug)}`, { fresh: true })),
    enabled: enabled && !!workspaceSlug,
    staleTime: 60_000,
  })
}

// Response types (match the API routes)
export interface DimensionRow {
  dim: string
  clicks: number
  impressions: number
  ctr: number
  position: number
  clicks_change: number | null
  impressions_change: number | null
  ctr_change: number | null
  position_change: number | null
  /** The previous period's own sums; absent (null) for a row that is new this period. */
  clicks_prev?: number | null
  impressions_prev?: number | null
  position_prev?: number | null
  clicks_delta?: number | null
  impressions_delta?: number | null
  /** First / last day with data across both periods (YYYY-MM-DD). */
  first_seen?: string | null
  last_seen?: string | null
}
export interface DimensionResponse { dimension: string; rows: DimensionRow[]; total: number; limit: number; offset: number }

// Queries
export interface GroupRow {
  id: string
  name: string
  clicks: number
  impressions: number
  ctr: number
  position: number
  clicks_change: number | null
  impressions_change: number | null
  ctr_change: number | null
  position_change: number | null
}
export function gscGroupQuery(workspaceSlug: string, filters: GscFilters, by: 'cluster' | 'group', sampleMode: boolean) {
  // Group-by ignores the bar's single-segment selectors (the grouping IS the segmentation);
  // country/device/text still apply, so strip branded/cluster/group from the params.
  const { branded: _b, cluster_id: _c, group_id: _g, ...params } = filtersToParams(filters)
  const all = { ...params, by }
  return {
    queryKey: ['gsc-group', workspaceSlug, all, sampleMode] as const,
    req: ['/api/organic/gsc/group', all] as [string, Record<string, string>],
    queryFn: (): Promise<{ by: string; rows: GroupRow[] }> => (sampleMode ? sample('organic.group', by) : getJson(`/api/organic/gsc/group?${qs(workspaceSlug, all)}`)),
  }
}
export function useGscGroup(workspaceSlug: string, filters: GscFilters, by: 'cluster' | 'group', enabled = true) {
  const sampleMode = useSampleMode()
  const q = gscGroupQuery(workspaceSlug, filters, by, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery({
    ...q,
    enabled: enabled && notGated && !!workspaceSlug,
    // Same grouping, new filters: keep the old rows on screen, dimmed, until the new ones land.
    placeholderData: keepPreviousIf((k) => (k[2] as { by?: string })?.by === by),
  })
}

/** How a dimension table first opens. Shared with the prefetch so the cache keys line up. */
export const DEFAULT_DIMENSION_VIEW = { sortMetric: 'clicks', sortDir: 'desc' as const, page: 0, pageSize: 25 }

export type GscTrend = 'highest' | 'growing' | 'declining'
export type GscDimensionOpts = {
  dimension: string; sortMetric: string; sortDir: 'asc' | 'desc'; page: number; pageSize: number; keywordType?: string
  /** growing / declining rank by absolute change on sortMetric. */
  trend?: GscTrend
  /** Also return rows that had data last period and none in this one. */
  includeLost?: boolean
}

/** The dimension table's query, as options, so the dashboard can prefetch the tabs nobody has opened yet. */
export function gscDimensionQuery(workspaceSlug: string, filters: GscFilters, opts: GscDimensionOpts, sampleMode: boolean) {
  const params = {
    ...filtersToParams(filters),
    dimension: opts.dimension,
    sort_metric: opts.sortMetric,
    trend: opts.trend ?? 'highest',
    sort_dir: opts.sortDir,
    limit: String(opts.pageSize),
    offset: String(opts.page * opts.pageSize),
    ...(opts.keywordType ? { keyword_type: opts.keywordType } : {}),
    // Only when asked, so the default view's cache key stays the one the overview request fills.
    ...(opts.trend && opts.trend !== 'highest' ? { sort_abs: '1' } : {}),
    ...(opts.includeLost ? { include_lost: '1' } : {}),
  }
  return {
    queryKey: ['gsc-dimension', workspaceSlug, params, sampleMode] as const,
    req: ['/api/organic/gsc/dimension', params] as [string, Record<string, string>],
    queryFn: (): Promise<DimensionResponse> => (sampleMode ? sample('organic.dimension', opts) : getJson(`/api/organic/gsc/dimension?${qs(workspaceSlug, params)}`)),
  }
}

export function useGscDimension(workspaceSlug: string, filters: GscFilters, opts: GscDimensionOpts, enabled = true) {
  const sampleMode = useSampleMode()
  const q = gscDimensionQuery(workspaceSlug, filters, opts, sampleMode)
  const notGated = useNotGated(q.queryKey)
  return useQuery<DimensionResponse>({
    ...q,
    enabled: enabled && notGated && !!workspaceSlug,
    placeholderData: keepPreviousIf((k) => (k[2] as { dimension?: string })?.dimension === opts.dimension),
  })
}
