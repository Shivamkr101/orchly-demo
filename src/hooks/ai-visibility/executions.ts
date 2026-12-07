/**
 * Prompt executions: the answers feed in the Responses tab and the prompt drawer.
 */
import { useQuery, queryOptions } from '@tanstack/react-query'

import { useSampleMode } from '@/lib/edition/sample'

import { appendPromptScope } from '@/stores/prompt-tag-filter-store'

import { getJson } from '@/lib/http'
import type { ExecutionRow } from '@/components/ai-visibility/PromptDrawer'
import { sample } from '@/lib/edition/sample'
import { windowFor, dayWindowKey, usePromptScope, appendBrand, type MaybeRange } from './shared'
export interface PromptExecutionsArgs {
  workspaceId: string | null | undefined
  topicId: string | null
  promptId: string | null
  dateRange: string
  customDateRange?: MaybeRange
  platform: string
  searchQuery?: string
  brand?: string
  light?: boolean
  page?: number
  scope?: string
  sampleMode: boolean
}

export function promptExecutionsQuery(a: PromptExecutionsArgs) {
  const win = windowFor(a.dateRange, a.customDateRange)
  // Tags narrow a list of prompts, never one prompt's own answers.
  const scope = a.promptId && a.promptId !== 'all' ? undefined : a.scope
  return queryOptions({
    queryKey: ['ai-prompt-executions', a.workspaceId, a.topicId, a.promptId, dayWindowKey(win), a.platform, a.searchQuery || '', a.brand || null,
      a.light ? 'light' : 'full', a.page ?? 1, scope || null, a.sampleMode ? a.dateRange : null, a.sampleMode],
    queryFn: async ({ signal }): Promise<{ data: ExecutionRow[]; total: number; error: null }> => {
      if (a.sampleMode) {
        return sample('ai-visibility.promptExecutions', { topicId: a.topicId, promptId: a.promptId, dateRange: a.dateRange, platform: a.platform, searchQuery: a.searchQuery })
      }
      if (!a.topicId || !a.workspaceId) return { data: [], total: 0, error: null }
      const params = new URLSearchParams({ workspace_id: a.workspaceId, topic_id: a.topicId, ...win, model: a.platform })
      if (a.promptId && a.promptId !== 'all') params.append('prompt_id', a.promptId)
      if (a.searchQuery) params.append('search', a.searchQuery)
      if (a.light) params.append('light', '1')
      if (a.page != null) { params.append('page', String(a.page)); params.append('page_size', '25') }
      appendPromptScope(params, scope)
      appendBrand(params, a.brand)
      const data = await getJson<{ executions?: ExecutionRow[]; total?: number }>(`/api/ai-visibility/prompt-executions?${params}`, { signal })
      return { data: data.executions || [], total: data.total ?? (data.executions?.length || 0), error: null }
    },
    enabled: a.sampleMode || !!a.topicId,
    staleTime: 10 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    // Only a page or filter change of the SAME prompt keeps the old rows; another prompt starts empty.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[3] === a.promptId ? prev : undefined),
  })
}

export function usePromptExecutions(a: Omit<PromptExecutionsArgs, 'sampleMode' | 'scope'>) {
  const sampleMode = useSampleMode()
  const scope = usePromptScope()
  return useQuery(promptExecutionsQuery({ ...a, scope, sampleMode: sampleMode }))
}
