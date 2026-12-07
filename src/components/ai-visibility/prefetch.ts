/**
 * Warm-ups for the AI Visibility section: the first query of each tab, built from the same option
 * factories the tabs use and the same filters (read from the section store), so a prefetch lands on
 * exactly the key the click will ask for.
 */
import type { QueryClient } from '@tanstack/react-query'
import type { DateRange } from 'react-day-picker'
import { useAIVisibilityStore, type SectionBrand } from '@/stores/ai-visibility-store'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { isSampleMode } from '@/lib/edition/sample'
import {
  analyticsQuery, citationsTabQuery, prefetchBrandRankings, promptListQuery, promptLimitsQuery, promptMetricsQuery,
  readPromptScope, sentimentQuery, topicsQuery, resolveRange, windowFor, type SectionBrandRow,
} from '@/hooks/useAIVisibilityData'
import { perceptionOverviewQuery } from './perception/use-perception'
import { fanoutListQuery, fanoutSummaryQuery } from './fanout-queries'
import { TAB_LOADERS } from './tab-loaders'

/** The analytics brand param: 'primary' for the own brand, else the simulated brand as JSON. */
export function brandParamFor(simulated: SectionBrand | null): string {
  return simulated ? JSON.stringify({ name: simulated.name, domain: simulated.domain }) : 'primary'
}

function context(qc: QueryClient) {
  const f = useAIVisibilityStore.getState()
  const workspaceId = useWorkspaceStore.getState().currentWorkspace?.id ?? null
  const sampleMode = isSampleMode()
  const brands = qc.getQueryData<SectionBrandRow[]>(['ai-brands', workspaceId ?? undefined, sampleMode]) ?? []
  const own = brands.find((b) => b.is_primary) ?? brands[0] ?? null
  const simulated = f.simulated && f.simulated.name !== own?.brand_name ? f.simulated : null
  return {
    f, workspaceId, sampleMode, own, simulated,
    scope: readPromptScope(workspaceId, sampleMode),
    simDomain: simulated?.domain || undefined,
  }
}

/** The Overview's heavy reads for the current filters, or for another date range (a preset hover). */
export function prefetchOverview(qc: QueryClient, override?: { dateRange: string; customDateRange?: DateRange }) {
  const c = context(qc)
  if (!c.workspaceId && !c.sampleMode) return
  const dateRange = override?.dateRange ?? c.f.dateRange
  const customDateRange = override ? override.customDateRange : c.f.customDateRange
  void qc.prefetchQuery(analyticsQuery({
    topicId: c.f.topic, dateRange, customDateRange, platform: c.f.platform, brand: brandParamFor(c.simulated),
    workspaceId: c.workspaceId, scope: c.scope, sampleMode: c.sampleMode,
  }))
  prefetchBrandRankings(qc, {
    topicId: c.f.topic, workspaceId: c.workspaceId, dateRange, customDateRange, platform: c.f.platform, sampleMode: c.sampleMode, scope: c.scope,
  })
}

/** Pointing at a tab: start its code chunk and its first read, so the click lands on data. */
export function warmTab(qc: QueryClient, tab: string) {
  const loader = TAB_LOADERS[tab as keyof typeof TAB_LOADERS]
  if (loader) void loader()
  const c = context(qc)
  if (!c.workspaceId && !c.sampleMode) return
  const { f } = c
  const ws = c.workspaceId

  switch (tab) {
    case 'overview':
      prefetchOverview(qc)
      break
    case 'prompts':
      void qc.prefetchQuery(promptMetricsQuery({
        workspaceId: ws, dateRange: f.dateRange, customDateRange: f.customDateRange, platform: f.platform,
        brandDomain: c.simDomain, scope: c.scope, sampleMode: c.sampleMode,
      }))
      break
    case 'citations':
      void qc.prefetchQuery(citationsTabQuery({
        topicId: f.topic || 'all', dateRange: f.dateRange, customDateRange: f.customDateRange, platform: f.platform,
        workspaceId: ws, contentTypeFilter: 'all', sourceTypeFilter: 'all', brandDomain: c.simDomain, scope: c.scope, sampleMode: c.sampleMode,
      }))
      break
    case 'competitors':
      prefetchBrandRankings(qc, {
        topicId: f.topic, workspaceId: ws, dateRange: f.dateRange, customDateRange: f.customDateRange, platform: f.platform, sampleMode: c.sampleMode, scope: c.scope,
      })
      break
    case 'perception': {
      const range = resolveRange(f.dateRange, f.customDateRange)
      void qc.prefetchQuery(perceptionOverviewQuery({ workspaceId: ws ?? undefined, range, platform: f.platform, brandId: null }, c.sampleMode))
      if (c.own) {
        void qc.prefetchQuery(sentimentQuery({
          workspaceId: ws ?? '', topicId: 'all', dateRange: f.dateRange, customDateRange: f.customDateRange, platform: f.platform,
          brand: JSON.stringify({ name: c.own.brand_name, domain: c.own.brand_domain ?? null }), scope: c.scope, sampleMode: c.sampleMode,
        }))
      }
      break
    }
    case 'query-fanouts': {
      const win = windowFor(f.dateRange, f.customDateRange)
      void qc.prefetchQuery(fanoutSummaryQuery({ workspaceId: ws, win, topicId: f.topic, platform: f.platform, scope: c.scope, sampleMode: c.sampleMode }))
      void qc.prefetchQuery(fanoutListQuery({
        workspaceId: ws, groupBy: 'prompt', win, topicId: f.topic, platform: f.platform, brandDomain: c.simDomain, scope: c.scope, sampleMode: c.sampleMode,
      }))
      break
    }
    case 'settings':
      void qc.prefetchQuery(promptListQuery(ws, c.sampleMode))
      void qc.prefetchQuery(topicsQuery(ws ?? '', c.sampleMode))
      void qc.prefetchQuery(promptLimitsQuery(ws))
      break
  }
}
