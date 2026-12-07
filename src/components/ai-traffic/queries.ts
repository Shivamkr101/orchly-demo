'use client'

/**
 * Every AI Traffic read, as React Query option factories, so a component and a hover prefetch build
 * the exact same key. Keys start with 'ai-traffic-' so query-persist keeps them for a reload, and
 * carry calendar days (resolveDateRange) so a reload finds the same key.
 */
import { useMemo } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { useAITrafficStore, resolveDateRange } from '@/stores/ai-traffic-store'
import { platformLogo, platformName } from '@/lib/platforms'
import type { AiTrafficOverview } from '@/lib/ai-traffic/overview'
import type { PageBreakdownRow, PagesPayload } from '@/lib/ai-traffic/pages'
import type { LogPage, LogRow } from '@/lib/ai-traffic/audit-log'
import type { StatusCodeRow } from './StatusCodesCard'
import { sample } from '@/lib/edition/sample'
import { getJson } from '@/lib/http'

// Filters

export interface TrafficFilters {
  platform: string
  startDate: string
  endDate: string
}

/** The header's filters as calendar days, stable across renders. */
export function useTrafficFilters(): TrafficFilters {
  const { platformFilter, dateRange, customDateRange } = useAITrafficStore()
  const from = customDateRange?.from?.getTime()
  const to = customDateRange?.to?.getTime()
  return useMemo(() => ({ platform: platformFilter, ...resolveDateRange(dateRange, from, to) }), [platformFilter, dateRange, from, to])
}

/** The filters as API params. */
function filterParams(slug: string, f: TrafficFilters): Record<string, string> {
  return { workspaceSlug: slug, startDate: f.startDate, endDate: f.endDate, ...(f.platform !== 'all' ? { platform: f.platform } : {}) }
}

// Analytics tab

export interface TrendRow { date: string; aiBotVisits: number; humanVisits: number }
export interface PlatformCardRow {
  platform: string; platformName: string; aiBotVisits: number; humanVisits: number
  aiBotChange?: number; humanChange?: number; icon?: string
}
export interface TopPlatformRow {
  platform: string; platformName: string; aiVisits: number; humanVisits: number; totalVisits: number
  percentage: number; icon?: string; botType?: string; botVisitsChange?: number; humanVisitsChange?: number
}
interface CountryRow { country: string; botVisits: number; humanVisits: number; totalVisits: number; botVisitsChange?: number; humanVisitsChange?: number }

/** What the Analytics tab draws, in the chart components' own terms. */
export interface MonitorData {
  trendData: TrendRow[]
  platformCards: PlatformCardRow[]
  topPlatforms: TopPlatformRow[]
  topCountries: CountryRow[]
  botTypeDistribution: { botType: string; count: number; percentage: number }[]
  statusCodes: StatusCodeRow[]
  platformTrendData: Record<string, TrendRow[]>
  totals: { botVisits: number; humanVisits: number; totalVisits: number; spoofedVisits?: number }
}

const toTrend = (d: { date: string; botVisits: number; humanVisits: number }): TrendRow =>
  ({ date: d.date, aiBotVisits: d.botVisits || 0, humanVisits: d.humanVisits || 0 })

/** The overview payload in the chart components' terms (aiBotVisits, logos, shares). */
function toMonitorData(o: AiTrafficOverview): MonitorData {
  const totalAll = o.topPlatforms.reduce((s, p) => s + (p.totalVisits || 0), 0)
  const platformTrendData: Record<string, TrendRow[]> = {}
  for (const [key, values] of Object.entries(o.platformTrendData)) platformTrendData[key] = values.map(toTrend)
  return {
    trendData: o.trendData.map(toTrend),
    platformCards: o.platformCards.map((p) => ({
      platform: p.platform, platformName: p.platformName, aiBotVisits: p.botVisits || 0, humanVisits: p.humanVisits || 0,
      aiBotChange: p.botVisitsChange || 0, humanChange: p.humanVisitsChange || 0,
      icon: p.icon || (p.platform === 'all' ? undefined : platformLogo(p.platform)),
    })),
    // Names and icons from the shared platform catalogue, so every platform reads by its name.
    topPlatforms: o.topPlatforms.map((p) => ({
      platform: p.platform, platformName: platformName(p.platform), aiVisits: p.botVisits || 0, humanVisits: p.humanVisits || 0,
      totalVisits: p.totalVisits || 0, percentage: totalAll > 0 ? Math.round(((p.totalVisits || 0) / totalAll) * 100) : 0,
      icon: p.icon || platformLogo(p.platform), botType: p.botType || 'Other',
      botVisitsChange: p.botVisitsChange || 0, humanVisitsChange: p.humanVisitsChange || 0,
    })),
    topCountries: o.topCountries,
    botTypeDistribution: o.botTypeDistribution,
    statusCodes: o.statusCodes,
    platformTrendData,
    totals: o.totals,
  }
}

export function aiTrafficOverviewQuery(slug: string, f: TrafficFilters, sampleMode: boolean) {
  return {
    queryKey: ['ai-traffic-overview', slug, f.platform, f.startDate, f.endDate, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<MonitorData> => {
      if (sampleMode) return sample('ai-traffic.monitor')
      const qs = new URLSearchParams(filterParams(slug, f))
      return toMonitorData(await getJson<AiTrafficOverview>(`/api/ai-traffic/overview?${qs}`, { signal }))
    },
    staleTime: 60_000,
  }
}

// Pages tab

export interface PagesView {
  sort: string
  dir: 'asc' | 'desc'
  search: string
  page: number
  pageSize: number
}
export const DEFAULT_PAGES_VIEW: PagesView = { sort: 'total', dir: 'desc', search: '', page: 0, pageSize: 25 }

function pagesQs(slug: string, f: TrafficFilters, v: Omit<PagesView, 'page' | 'pageSize'>, limit: number, offset: number) {
  return new URLSearchParams({
    ...filterParams(slug, f), sort: v.sort, dir: v.dir, limit: String(limit), offset: String(offset),
    ...(v.search ? { search: v.search } : {}),
  })
}

export function aiTrafficPagesQuery(slug: string, f: TrafficFilters, v: PagesView, sampleMode: boolean) {
  return {
    queryKey: ['ai-traffic-pages', slug, f.platform, f.startDate, f.endDate, v.sort, v.dir, v.search, v.page, v.pageSize, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<PagesPayload> => {
      if (sampleMode) return sample('ai-traffic.pages', v)
      return getJson<PagesPayload>(`/api/ai-traffic/pages?${pagesQs(slug, f, v, v.pageSize, v.page * v.pageSize)}`, { signal })
    },
    staleTime: 60_000,
  }
}

/** Every page matching the filters, for the CSV export (bounded server-side). */
export async function fetchAllPages(slug: string, f: TrafficFilters, v: PagesView, sampleMode: boolean): Promise<PageBreakdownRow[]> {
  if (sampleMode) return (await sample<PagesPayload>('ai-traffic.pages', { ...v, page: 0, pageSize: 10_000 })).pages
  return (await getJson<PagesPayload>(`/api/ai-traffic/pages?${pagesQs(slug, f, v, 10_000, 0)}`)).pages
}

// Traffic log tab

export interface LogView { search: string; page: number; pageSize: number }
export const DEFAULT_LOG_VIEW: LogView = { search: '', page: 0, pageSize: 25 }

export type AuditLog = LogRow & { id: string }

function logParams(slug: string, f: TrafficFilters, v: Pick<LogView, 'search'>) {
  return { ...filterParams(slug, f), ...(v.search ? { search: v.search } : {}) }
}

export function aiTrafficLogQuery(slug: string, f: TrafficFilters, v: LogView, sampleMode: boolean) {
  return {
    queryKey: ['ai-traffic-log', slug, f.platform, f.startDate, f.endDate, v.search, v.page, v.pageSize, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<LogPage> => {
      if (sampleMode) return sample('ai-traffic.log', v.pageSize)
      const qs = new URLSearchParams({ ...logParams(slug, f, v), page: String(v.page + 1), limit: String(v.pageSize) })
      return getJson<LogPage>(`/api/ai-traffic/audit-logs?${qs}`, { signal })
    },
    // A log is live: refetch whenever the tab is looked at again.
    staleTime: 15_000,
  }
}

/** The link that downloads every matching visit as CSV (streamed by the server). */
export function trafficLogExportUrl(slug: string, f: TrafficFilters, v: Pick<LogView, 'search'>): string {
  return `/api/ai-traffic/audit-logs/export?${new URLSearchParams(logParams(slug, f, v))}`
}

// Tracking status, site domain, health

export interface TrackingIntegration {
  platform: string
  configured?: boolean
  /** Chosen as the tracking source but not usable yet (GA not connected / no property picked). */
  needsSetup?: 'not_connected' | 'no_property' | null
  /** Connected, but no visit has been tracked through it yet, so it is not verified as working. */
  pending?: boolean
  domain?: string | null
  connectedAt?: string | null
  cmsPlatform?: string | null
}
export interface TrackingStatus { integration: TrackingIntegration | null; gaConnected?: boolean; gaHasProperty?: boolean }

/** The workspace's chosen tracking method: the setup fallback, the picker and Settings share it. */
export function aiTrafficStatusQuery(slug: string, sampleMode: boolean) {
  return {
    queryKey: ['ai-traffic-status', slug, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<TrackingStatus> => {
      if (sampleMode) return sample('ai-traffic.status')
      const res = await fetch(`/api/ai-traffic/integrations/status?workspaceSlug=${encodeURIComponent(slug)}`, { signal })
      return res.ok ? res.json() : { integration: null }
    },
    staleTime: 60_000,
  }
}

/** The site's domain, which the Pages tab prefixes to paths to make links. */
export function aiTrafficDomainQuery(slug: string, sampleMode: boolean) {
  return {
    queryKey: ['ai-traffic-domain', slug, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<string | null> => {
      if (sampleMode) return null
      const res = await fetch(`/api/ai-traffic/workspace-domain?workspaceSlug=${encodeURIComponent(slug)}`, { signal })
      return res.ok ? ((await res.json())?.domain ?? null) : null
    },
    staleTime: 10 * 60_000,
  }
}

export interface TrackingHealth {
  lastEventAt: string | null
  lastEventPlatform: string | null
  lastEventType: string | null
  events7d: number
  bot7d: number
  human7d: number
  events30d: number
}

export function aiTrafficHealthQuery(slug: string, sampleMode: boolean) {
  return {
    queryKey: ['ai-traffic-health', slug, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<TrackingHealth | null> => {
      if (sampleMode) return sample('ai-traffic.health')
      const res = await fetch(`/api/ai-traffic/settings/health?workspace=${encodeURIComponent(slug)}`, { signal })
      return res.ok ? res.json() : null
    },
    staleTime: 60_000,
  }
}

// Prefetch

/**
 * Warm the first screen of a tab: its default view under the current filters. Called on tab hover
 * and when the page mounts (alongside the plan and setup checks rather than after them).
 */
export function prefetchTabData(qc: QueryClient, tab: string, slug: string, f: TrafficFilters, sampleMode: boolean) {
  if (!slug) return
  if (tab === 'analytics') void qc.prefetchQuery(aiTrafficOverviewQuery(slug, f, sampleMode))
  else if (tab === 'pages') {
    void qc.prefetchQuery(aiTrafficPagesQuery(slug, f, DEFAULT_PAGES_VIEW, sampleMode))
    void qc.prefetchQuery(aiTrafficDomainQuery(slug, sampleMode))
  } else if (tab === 'audit-logs') void qc.prefetchQuery(aiTrafficLogQuery(slug, f, DEFAULT_LOG_VIEW, sampleMode))
  else if (tab === 'settings') {
    void qc.prefetchQuery(aiTrafficStatusQuery(slug, sampleMode))
    void qc.prefetchQuery(aiTrafficHealthQuery(slug, sampleMode))
  }
}
