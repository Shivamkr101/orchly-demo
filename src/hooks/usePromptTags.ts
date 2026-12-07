/**
 * Prompt tags on the client: the workspace's tag list plus the writes that change it.
 * Every write refreshes the tag list and any prompt list, so chips and counts stay in step.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PromptTag, TagColor } from '@/lib/ai-visibility/prompt-tag-store'
import { sample, useSampleMode } from '@/lib/edition/sample'

export type { PromptTag, TagColor }

const tagsKey = (workspaceId: string) => ['prompt-tags', workspaceId] as const

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || 'Something went wrong')
  return json as T
}

/** The workspace's tags; the sample tags in sample mode, whatever workspace is passed. */
export function usePromptTags(workspaceId: string | null | undefined) {
  const sampleMode = useSampleMode()
  return useQuery({
    queryKey: sampleMode ? ['prompt-tags', 'sample'] : tagsKey(workspaceId ?? ''),
    queryFn: async ({ signal }): Promise<PromptTag[]> => {
      if (sampleMode) return sample('ai-visibility.promptTags')
      const res = await fetch(`/api/ai-visibility/tags?workspace_id=${workspaceId}`, { signal })
      if (!res.ok) throw new Error('Failed to load tags')
      return ((await res.json()).tags ?? []) as PromptTag[]
    },
    enabled: sampleMode || !!workspaceId,
    staleTime: 60_000,
  })
}

export function usePromptTagMutations(workspaceId: string) {
  const qc = useQueryClient()
  const refresh = () => {
    qc.invalidateQueries({ queryKey: tagsKey(workspaceId) })
    qc.invalidateQueries({ queryKey: ['ai-prompts'] })
    qc.invalidateQueries({ queryKey: ['shopping-prompts'] })
  }

  const create = useMutation({
    mutationFn: (v: { name: string; color?: TagColor }) =>
      send<{ tag: PromptTag }>('/api/ai-visibility/tags', {
        method: 'POST',
        body: JSON.stringify({ workspace_id: workspaceId, ...v }),
      }).then((r) => r.tag),
    onSuccess: refresh,
  })

  const update = useMutation({
    mutationFn: (v: { id: string; name?: string; color?: TagColor }) =>
      send(`/api/ai-visibility/tags/${v.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ workspace_id: workspaceId, name: v.name, color: v.color }),
      }),
    onSuccess: refresh,
  })

  const remove = useMutation({
    mutationFn: (id: string) =>
      send(`/api/ai-visibility/tags/${id}?workspace_id=${workspaceId}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })

  /** `set` replaces tags on the prompts; `add`/`remove` edit them in bulk. */
  const assign = useMutation({
    mutationFn: (v: { promptIds: string[]; set?: string[]; add?: string[]; remove?: string[] }) =>
      send<{ updated: number }>('/api/ai-visibility/tags/assign', {
        method: 'POST',
        body: JSON.stringify({ workspace_id: workspaceId, prompt_ids: v.promptIds, set: v.set, add: v.add, remove: v.remove }),
      }),
    onSuccess: refresh,
  })

  return { create, update, remove, assign }
}
