/**
 * What the AI Visibility pages need before any metric: first-run status, topics, brands and the plan's
 * prompt allowance.
 */
import { useQuery, queryOptions } from '@tanstack/react-query'

import { useSampleMode } from '@/lib/edition/sample'

import { getJson } from '@/lib/http'
import type { SectionTopic } from '@/components/ai-visibility/section-topic'
import { sample } from '@/lib/edition/sample'
interface ExecutionStatus {
  hasAnyExecution: boolean
  hasCompletedExecution: boolean
  hasFailedExecution: boolean
  enabledPromptCount: number
}

function executionStatusQuery(workspaceId: string | undefined, sampleMode: boolean) {
  return queryOptions({
    queryKey: ['ai-execution-status', workspaceId, sampleMode],
    queryFn: async ({ signal }): Promise<ExecutionStatus> => {
      if (sampleMode) return sample('ai-visibility.executionStatus')
      return getJson(`/api/ai-visibility/execution-status?workspace_id=${workspaceId}`, { signal })
    },
    enabled: !!workspaceId,
    staleTime: 30 * 1000,
    gcTime: 2 * 60 * 1000,
    // Poll while the first run is still going.
    refetchInterval: (query) => {
      const data = query.state.data
      if (!data) return false
      return data.enabledPromptCount > 0 && !data.hasAnyExecution ? 30 * 1000 : false
    },
    refetchIntervalInBackground: false,
  })
}

export function useAIVisibilityExecutionStatus(workspaceId: string | undefined) {
  const sampleMode = useSampleMode()
  return useQuery(executionStatusQuery(workspaceId, sampleMode))
}

// Topics
export function topicsQuery(workspaceId: string, sampleMode: boolean) {
  return queryOptions({
    queryKey: ['ai-topics', workspaceId, sampleMode],
    queryFn: async ({ signal }): Promise<{ data: SectionTopic[]; error: null }> => {
      if (sampleMode) return { data: await sample('ai-visibility.topics'), error: null }
      const data = await getJson<{ topics?: SectionTopic[] }>(`/api/ai-visibility/topics?workspace_id=${workspaceId}`, { signal })
      return { data: data.topics || [], error: null }
    },
    enabled: !!workspaceId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
  })
}

export function useTopics(workspaceId: string) {
  const sampleMode = useSampleMode()
  return useQuery(topicsQuery(workspaceId, sampleMode))
}

// Brands (own + tracked competitors, for the brand picker)
export interface SectionBrandRow { brand_name: string; brand_domain: string | null; is_primary: boolean; brand_id?: string }

function brandsQuery(workspaceId: string | undefined, sampleMode: boolean) {
  return queryOptions({
    queryKey: ['ai-brands', workspaceId, sampleMode],
    queryFn: async ({ signal }): Promise<SectionBrandRow[]> => {
      if (sampleMode) return sample('ai-visibility.brands')
      const json = await getJson<{ brands?: { name: string; domain: string | null; is_primary: boolean; brand_id?: string }[] }>(`/api/ai-visibility/brands?workspace_id=${workspaceId}`, { signal })
      return (json.brands || []).map((b) => ({ brand_name: b.name, brand_domain: b.domain, is_primary: b.is_primary, brand_id: b.brand_id }))
    },
    enabled: sampleMode || !!workspaceId,
    staleTime: 5 * 60 * 1000,
  })
}

export function useSectionBrands(workspaceId: string | undefined) {
  const sampleMode = useSampleMode()
  return useQuery(brandsQuery(workspaceId, sampleMode))
}

// Prompt limits (plan allowance and the platforms it covers)
export interface PromptLimits {
  current_count: number
  /** null when the install has no prompt limit (community edition). */
  prompt_limit: number | null
  remaining_prompts: number | null
  plan_name?: string
  allowed_models?: string[]
}

/** One query for every reader (filters, Settings, the add-prompts dialogs); writes invalidate it. */
export function promptLimitsQuery(workspaceId: string | null | undefined) {
  return queryOptions({
    queryKey: ['prompt-limits', workspaceId ?? ''],
    queryFn: ({ signal }) => getJson<PromptLimits>(`/api/ai-visibility/prompt-limits?workspace_id=${workspaceId}`, { signal }),
    enabled: !!workspaceId,
    staleTime: 10 * 60 * 1000,
  })
}
