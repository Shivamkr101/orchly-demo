/**
 * Query Fanouts: React Query option factories, shared by the tab, its sub-tables and the header's
 * hover prefetch. Keys start with 'fanout-' (persisted across a reload, see lib/query-persist).
 */
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { appendPromptScope } from '@/stores/prompt-tag-filter-store'
import type { DayWindow } from '@/hooks/useAIVisibilityData'
import { sample } from '@/lib/edition/sample'

/* `occurrences` is "Total searches" and `search_rate` is "Search rate": the keys are the API's names. */
export type FanoutMetricKey = 'unique_queries' | 'occurrences' | 'search_rate'

export interface FanoutSeriesPoint {
  date: string
  unique_queries: number
  occurrences: number
  executions: number
  total_executions: number
  search_rate: number | null
}

export interface FanoutSummaryResponse {
  unique_queries: number
  occurrences: number
  executions: number
  total_executions: number
  search_rate: number | null
  search_rate_platforms: string[]
  changes: Record<FanoutMetricKey, number | null>
  series: FanoutSeriesPoint[]
}

/** A row of the By Query table. */
export interface FanoutByQuery {
  query_normalized: string
  query_text: string
  times_used: number
  prompt_count: number
  models: string[]
  primary_brand_mentions: number
  visibility_score: number
}

/** A row of the By Prompt table. */
export interface FanoutByPrompt {
  prompt_id: string
  prompt_text: string
  fanout_query_count: number
  times_shown: number
  models: string[]
  top_queries: string[]
}

/** One execution that ran a fan-out query. */
export interface FanoutQueryExecution {
  execution_id: string
  prompt_id: string
  prompt_text: string
  model: string
  executed_at: string
  citation_urls: string[] | null
}

/** One fan-out query a prompt produced. */
export interface FanoutPromptQuery {
  query_normalized: string
  query_text: string
  times_used: number
  models: string[]
  visibility_score: number
}

interface FanoutBase {
  workspaceId?: string | null
  win: DayWindow
  topicId?: string | null
  platform: string
  scope?: string
  sampleMode: boolean
}

export function fanoutSummaryQuery(a: FanoutBase) {
  return queryOptions({
    queryKey: ['fanout-summary', a.workspaceId ?? null, a.topicId || 'all', a.platform || 'all', a.win.start_date, a.win.end_date, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<FanoutSummaryResponse> => {
      if (a.sampleMode) return sample('fanout.summary')
      const params = new URLSearchParams({ workspace_id: a.workspaceId || '', ...a.win })
      if (a.topicId && a.topicId !== 'all') params.set('topic_id', a.topicId)
      if (a.platform && a.platform !== 'all') params.set('model', a.platform)
      appendPromptScope(params, a.scope)
      const res = await fetch(`/api/ai-visibility/fanout-queries/summary?${params}`, { signal })
      if (!res.ok) throw new Error('Failed to load fan-out summary')
      return res.json()
    },
    enabled: a.sampleMode || !!a.workspaceId,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

export function fanoutListQuery(a: FanoutBase & { groupBy: 'query' | 'prompt'; brandDomain?: string }) {
  return queryOptions({
    queryKey: ['fanout-queries', a.workspaceId ?? null, a.groupBy, a.win.start_date, a.win.end_date, a.topicId || 'all', a.platform || 'all',
      a.brandDomain || null, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<{ data: (FanoutByQuery | FanoutByPrompt)[]; total: number; group_by?: string }> => {
      if (a.sampleMode) return sample('fanout.list', a.groupBy)
      if (!a.workspaceId) return { data: [], total: 0 }
      const params = new URLSearchParams({ workspace_id: a.workspaceId, group_by: a.groupBy, ...a.win })
      if (a.topicId && a.topicId !== 'all') params.set('topic_id', a.topicId)
      if (a.platform && a.platform !== 'all') params.set('model', a.platform)
      if (a.brandDomain) params.set('brand_domain', a.brandDomain)
      appendPromptScope(params, a.scope)
      const res = await fetch(`/api/ai-visibility/fanout-queries?${params}`, { signal })
      if (!res.ok) throw new Error('Failed to load fanout queries')
      return res.json()
    },
    enabled: a.sampleMode || !!a.workspaceId,
    staleTime: 60_000,
    // Keep rows through a filter change, not across By Prompt / By Query (different columns).
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === a.groupBy ? prev : undefined),
  })
}

export function fanoutDetailsQuery(a: Omit<FanoutBase, 'topicId'> & { queryNormalized: string }) {
  return queryOptions({
    queryKey: ['fanout-details', a.workspaceId ?? null, a.queryNormalized, a.win.start_date, a.win.end_date, a.platform, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<{ query_normalized: string; executions: FanoutQueryExecution[]; total: number }> => {
      if (a.sampleMode) return sample('fanout.details', a.queryNormalized)
      const params = new URLSearchParams({ workspace_id: a.workspaceId || '', query_normalized: a.queryNormalized, ...a.win })
      if (a.platform !== 'all') params.set('model', a.platform)
      appendPromptScope(params, a.scope)
      const res = await fetch(`/api/ai-visibility/fanout-queries/details?${params}`, { signal })
      if (!res.ok) throw new Error('Failed to load details')
      return res.json()
    },
    staleTime: 5 * 60_000,
  })
}

export function fanoutPromptQueriesQuery(a: Omit<FanoutBase, 'topicId' | 'scope'> & { promptId: string; brandDomain?: string }) {
  return queryOptions({
    queryKey: ['fanout-prompt-queries', a.workspaceId ?? null, a.promptId, a.win.start_date, a.win.end_date, a.platform, a.brandDomain || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<{ prompt_id: string; queries: FanoutPromptQuery[]; total: number }> => {
      if (a.sampleMode) return sample('fanout.promptQueries', a.promptId)
      const params = new URLSearchParams({ workspace_id: a.workspaceId || '', prompt_id: a.promptId, ...a.win })
      if (a.platform !== 'all') params.set('model', a.platform)
      if (a.brandDomain) params.set('brand_domain', a.brandDomain)
      const res = await fetch(`/api/ai-visibility/fanout-queries/prompt-queries?${params}`, { signal })
      if (!res.ok) throw new Error('Failed to load prompt queries')
      return res.json()
    },
    staleTime: 5 * 60_000,
  })
}
