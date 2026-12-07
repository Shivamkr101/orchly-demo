/**
 * The tracked prompt list and its per-prompt metrics.
 */
import { useQuery, keepPreviousData, queryOptions } from '@tanstack/react-query'

import { useSampleMode } from '@/lib/edition/sample'

import { appendPromptScope } from '@/stores/prompt-tag-filter-store'

import { getJson } from '@/lib/http'
import type { PromptSourceRow } from '@/components/ai-visibility/PromptsListView'
import type { SettingsPrompt } from '@/components/ai-visibility/settings/prompt-options'
import { sample } from '@/lib/edition/sample'
import { windowFor, dayWindowKey, usePromptScope, type MaybeRange } from './shared'
/**
 * The workspace's prompts without metrics (Settings, CSV import). Keyed under 'ai-prompts' so every
 * prompt write that invalidates ['ai-prompts'] refreshes it too.
 */
export function promptListQuery(workspaceId: string | null | undefined, sampleMode: boolean) {
  return queryOptions({
    queryKey: ['ai-prompts', 'list', workspaceId ?? null, sampleMode],
    queryFn: async ({ signal }): Promise<{ data: SettingsPrompt[]; error: null }> => {
      if (sampleMode) return { data: await sample('ai-visibility.prompts'), error: null }
      const data = await getJson<{ prompts?: SettingsPrompt[] }>(`/api/ai-visibility/prompts?workspace_id=${workspaceId}&metrics=0`, { signal })
      return { data: data.prompts || [], error: null }
    },
    enabled: sampleMode || !!workspaceId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
  })
}

export function usePromptList(workspaceId: string | null | undefined, enabled = true) {
  const sampleMode = useSampleMode()
  return useQuery({ ...promptListQuery(workspaceId, sampleMode), enabled: enabled && (sampleMode || !!workspaceId) })
}

export interface PromptMetricsArgs {
  workspaceId: string | null | undefined
  dateRange: string
  customDateRange?: MaybeRange
  platform: string
  /** Simulate a brand's per-prompt metrics (defaults to the own brand). */
  brandDomain?: string
  scope?: string
  sampleMode: boolean
}

/**
 * Every prompt in the workspace with its metrics for the window. The Prompts tab's topic rail
 * narrows these rows in the browser: each prompt's metrics do not depend on which topics are shown.
 */
export function promptMetricsQuery(a: PromptMetricsArgs) {
  const win = windowFor(a.dateRange, a.customDateRange)
  return queryOptions({
    queryKey: ['ai-prompts', 'metrics', a.workspaceId ?? null, dayWindowKey(win), a.platform || 'all', a.brandDomain || null, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<{ data: PromptSourceRow[]; error: null }> => {
      if (a.sampleMode) return { data: await sample('ai-visibility.prompts'), error: null }
      const params = new URLSearchParams({ workspace_id: a.workspaceId!, ...win })
      if (a.platform && a.platform !== 'all') params.append('model', a.platform)
      if (a.brandDomain) params.append('brand_domain', a.brandDomain)
      appendPromptScope(params, a.scope)
      const data = await getJson<{ prompts?: PromptSourceRow[] }>(`/api/ai-visibility/prompts?${params}`, { signal })
      return { data: data.prompts || [], error: null }
    },
    enabled: a.sampleMode || !!a.workspaceId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  })
}

export function usePromptMetrics(a: Omit<PromptMetricsArgs, 'sampleMode' | 'scope'>) {
  const sampleMode = useSampleMode()
  const scope = usePromptScope(a.workspaceId)
  return useQuery(promptMetricsQuery({ ...a, scope, sampleMode: sampleMode }))
}
