/**
 * The Overview tab's metrics.
 */
import { useQuery, keepPreviousData, queryOptions } from '@tanstack/react-query'

import { useSampleMode } from '@/lib/edition/sample'

import { appendPromptScope } from '@/stores/prompt-tag-filter-store'

import { getJson } from '@/lib/http'
import type {
  CitedDomain, CompetitorStats, ModelStats, OverallStats, SentimentAnalysis, TopicStats, TrendDay,
} from '@/lib/ai-visibility/tinybird-analytics'
import type { getRecentBrandMentions } from '@/lib/ai-visibility/recent-mentions'
import { sample } from '@/lib/edition/sample'
import { windowFor, dayWindowKey, usePromptScope, appendBrand, type MaybeRange } from './shared'

/** GET /api/ai-visibility/analytics, with the previous period folded into the `all*` fields. */
export interface OverviewAnalytics {
  trends: TrendDay[]
  competitors: CompetitorStats[]
  byModel: Record<string, ModelStats>
  overall: Partial<OverallStats>
  sentimentAnalysis: SentimentAnalysis | null
  topTopics: TopicStats[]
  citations: CitedDomain[]
  citationsFlat: CitedDomain[]
  topDomains: CitedDomain[]
  recentMentions: Awaited<ReturnType<typeof getRecentBrandMentions>>
  /** Previous and current period together, for the changes. */
  allTrends?: TrendDay[]
  allCompetitors?: CompetitorStats[]
  allByModel?: Record<string, ModelStats>
}

type AnalyticsResponse = OverviewAnalytics & {
  previousPeriod?: { competitors: CompetitorStats[]; byModel: Record<string, ModelStats>; topTopics: TopicStats[]; trends: TrendDay[] }
}
export interface AnalyticsArgs {
  topicId: string | null
  dateRange: string
  customDateRange?: MaybeRange
  platform: string
  /** 'primary' for the own brand, else a brand JSON {name, domain}. */
  brand: string
  workspaceId?: string | null
  scope?: string
  sampleMode: boolean
}

export function analyticsQuery(a: AnalyticsArgs) {
  const win = windowFor(a.dateRange, a.customDateRange)
  return queryOptions({
    queryKey: ['ai-analytics', a.topicId || 'all', dayWindowKey(win), a.platform || 'all', a.brand || 'primary', a.workspaceId ?? null,
      a.scope || null, a.sampleMode ? a.dateRange : null, a.sampleMode],
    queryFn: async ({ signal }): Promise<{ data: OverviewAnalytics | null; error: null }> => {
      if (a.sampleMode) {
        const custom = a.customDateRange?.from && a.customDateRange?.to ? { from: a.customDateRange.from, to: a.customDateRange.to } : undefined
        return { data: await sample<OverviewAnalytics>('ai-visibility.analytics', a.topicId, a.dateRange, a.platform, a.brand, custom), error: null }
      }
      if (!a.workspaceId) return { data: null, error: null }
      const params = new URLSearchParams({ ...win, workspace_id: a.workspaceId })
      if (a.topicId && a.topicId !== 'all') params.append('topic_id', a.topicId)
      if (a.platform && a.platform !== 'all') params.append('model', a.platform)
      appendPromptScope(params, a.scope)
      appendBrand(params, a.brand)
      // Current and previous period in one request.
      params.append('include_previous', 'true')
      const data = await getJson<{ analytics: AnalyticsResponse }>(`/api/ai-visibility/analytics?${params}`, { signal })
      const analytics = data.analytics
      if (analytics?.previousPeriod) {
        const prev = analytics.previousPeriod
        analytics.allTrends = [...(prev.trends || []), ...(analytics.trends || [])]
        analytics.allCompetitors = prev.competitors || analytics.competitors
        analytics.allByModel = prev.byModel || analytics.byModel
        delete analytics.previousPeriod
      }
      return { data: analytics, error: null }
    },
    enabled: a.sampleMode || !!a.workspaceId,
    staleTime: 10 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData,
  })
}

export function useAnalytics(a: Omit<AnalyticsArgs, 'sampleMode' | 'scope'>) {
  const sampleMode = useSampleMode()
  const scope = usePromptScope(a.workspaceId)
  return useQuery(analyticsQuery({ ...a, scope, sampleMode: sampleMode }))
}
