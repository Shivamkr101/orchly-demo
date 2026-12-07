/**
 * Brand rankings: Top Visible Brands and the Performance Matrix, by platform, topic or country.
 */
import { useQuery, keepPreviousData, queryOptions, type QueryClient } from '@tanstack/react-query'

import type { BrandRankings, RankingDimension } from '@/lib/ai-visibility/brand-rankings'
import { useSampleMode } from '@/lib/edition/sample'

import { appendPromptScope } from '@/stores/prompt-tag-filter-store'

import { getJson } from '@/lib/http'
import { sample } from '@/lib/edition/sample'
import { usePromptScope, type MaybeRange, windowFor, windowKey } from './shared'
type RankingsAll = Partial<Record<RankingDimension, BrandRankings>>

/** Set once the route answers dimension=all with only one dimension (an older deploy): stop asking. */
let rankingsAllUnsupported = false

interface RankingsArgs {
  topicId: string | null
  workspaceId: string | null
  dateRange: string
  customDateRange?: MaybeRange
  platform: string
  source: 'ai' | 'shopping'
  sampleMode: boolean
  scope?: string
}

function rankingsParams(a: RankingsArgs, dimension: string) {
  const params = new URLSearchParams({ workspace_id: a.workspaceId!, dimension, ...windowFor(a.dateRange, a.customDateRange) })
  if (a.topicId && a.topicId !== 'all') params.set('topic_id', a.topicId)
  if (a.platform && a.platform !== 'all') params.set('model', a.platform)
  appendPromptScope(params, a.scope)
  return params
}

/** All three dimensions in one payload, so the Platform / Topic / Prompt switch costs nothing. */
function brandRankingsAllQuery(a: RankingsArgs) {
  return queryOptions({
    queryKey: ['ai-brand-rankings', 'all', a.source, a.topicId || 'all', a.workspaceId, windowKey(a.dateRange, a.customDateRange), a.platform || 'all', a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<RankingsAll> => {
      if (a.sampleMode) return sample('ai-visibility.rankingsAll', a.source)
      const res = await fetch(`/api/ai-visibility/brand-rankings?${rankingsParams(a, 'all')}`, { signal })
      if (res.status === 400) { rankingsAllUnsupported = true; return {} }
      if (!res.ok) throw new Error('Failed to fetch brand rankings')
      const json = await res.json()
      if (json?.platform && json?.topic && json?.prompt) return json
      rankingsAllUnsupported = true
      return {}
    },
    enabled: a.sampleMode || !!a.workspaceId,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    placeholderData: keepPreviousData,
  })
}

/** One dimension: Shopping's route, or the fallback while the AI route has no dimension=all. */
function brandRankingsQuery(view: RankingDimension, a: RankingsArgs) {
  return queryOptions({
    queryKey: ['ai-brand-rankings', view, a.source, a.topicId || 'all', a.workspaceId, windowKey(a.dateRange, a.customDateRange), a.platform || 'all', a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<BrandRankings> => {
      if (a.sampleMode) return sample('ai-visibility.rankings', a.source, view)
      const route = a.source === 'shopping' ? 'shopping' : 'ai-visibility'
      return getJson(`/api/${route}/brand-rankings?${rankingsParams(a, view)}`, { signal })
    },
    enabled: a.sampleMode || !!a.workspaceId,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    // Keep the last table on screen while a filter changes, but never across a dimension switch:
    // topic rows under a Platform header would be wrong, not just stale.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === view ? prev : undefined),
  })
}

/** The AI rankings prefetch for a tab hover: the combined payload, or the default dimension. */
export function prefetchBrandRankings(qc: QueryClient, a: Omit<RankingsArgs, 'source'>, fallbackView: RankingDimension = 'platform') {
  const args = { ...a, source: 'ai' as const }
  if (!rankingsAllUnsupported || a.sampleMode) void qc.prefetchQuery(brandRankingsAllQuery(args))
  else void qc.prefetchQuery(brandRankingsQuery(fallbackView, args))
}

/**
 * Brand rankings for a dimension. `source` picks the data: AI Visibility's brand mentions, or Shopping's
 * product cards (the same payload shape, so the same cards render both). `sampleOnly` forces sample
 * answers, for a preview behind a setup card.
 */
export function useBrandRankings(
  view: RankingDimension,
  topicId: string | null,
  workspaceId: string | null,
  dateRange: string,
  platform: string,
  customDateRange?: MaybeRange,
  source: 'ai' | 'shopping' = 'ai',
  sampleOnly = false,
) {
  const sampleMode = useSampleMode()
  const scope = usePromptScope(workspaceId)
  const args: RankingsArgs = { topicId, workspaceId, dateRange, customDateRange, platform, source, sampleMode: sampleMode || sampleOnly, scope }

  // Shopping has no combined payload; the AI route does (or falls back once, per page load).
  const useAll = source === 'ai' && (!rankingsAllUnsupported || args.sampleMode)
  const all = useQuery({ ...brandRankingsAllQuery(args), enabled: useAll && (args.sampleMode || !!workspaceId) })
  const allMissing = useAll && all.isFetched && !all.isPlaceholderData && !all.data?.[view]
  const perView = useQuery({ ...brandRankingsQuery(view, args), enabled: (!useAll || allMissing) && (args.sampleMode || !!workspaceId) })

  if (useAll && !allMissing) {
    const data = all.data?.[view]
    return { data, isLoading: all.isLoading || (!data && all.isFetching), isFetching: all.isFetching, isPlaceholderData: all.isPlaceholderData, dataUpdatedAt: all.dataUpdatedAt }
  }
  return { data: perView.data, isLoading: perView.isLoading, isFetching: perView.isFetching, isPlaceholderData: perView.isPlaceholderData, dataUpdatedAt: perView.dataUpdatedAt }
}
