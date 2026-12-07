/**
 * One answer in full, for the drawers.
 */
import { queryOptions } from '@tanstack/react-query'

import { getJson } from '@/lib/http'
import type { AnswerDetail } from '@/components/ai-visibility/ResponseDetailDrawer'

/** One tracked answer with its body and citations; perception answers read their own route. */
export function responseDetailQuery(id: string | null | undefined, source: 'tracked' | 'perception' = 'tracked', workspaceId?: string) {
  return queryOptions({
    queryKey: ['ai-response', source, id ?? null, source === 'perception' ? workspaceId ?? null : null],
    queryFn: async ({ signal }): Promise<AnswerDetail | null> => {
      const url = source === 'perception'
        ? `/api/ai-visibility/perception/answers/${id}?workspace_id=${workspaceId}`
        : `/api/ai-visibility/responses/${id}`
      // The perception route wraps the answer in `data`; the tracked one returns it bare.
      const j = await getJson<AnswerDetail & { data?: AnswerDetail }>(url, { signal })
      return (source === 'perception' ? j.data : j) ?? null
    },
    enabled: !!id,
    staleTime: 30 * 60 * 1000,
  })
}
