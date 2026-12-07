/**
 * Citations: the sources AI answers cite, for the Sources tab and the prompt drawer.
 */
import { useQuery, keepPreviousData, queryOptions } from '@tanstack/react-query'

import { useSampleMode } from '@/lib/edition/sample'

import { appendPromptScope } from '@/stores/prompt-tag-filter-store'

import { getJson } from '@/lib/http'
import type { CitationsPayload } from '@/components/ai-visibility/citations/NestedCitationsTable'
import { sample } from '@/lib/edition/sample'
import { windowFor, dayWindowKey, usePromptScope, type MaybeRange } from './shared'
export interface CitationsArgs {
  topicId: string | null
  dateRange: string
  customDateRange?: MaybeRange
  platform: string
  workspaceId?: string | null
  /** Server-side search; only used when the loaded payload is not the whole list. */
  searchQuery?: string
  page?: number
  pageSize?: number
  contentTypeFilter?: string
  sourceTypeFilter?: string
  /** Pages for every domain in the payload, not only the domain rows. */
  includeAllPages?: boolean
  /** Server-side ownership filter; the Citations tab filters in the browser instead. */
  brandFilter?: 'all' | 'own' | 'competitor'
  /** Simulate/view-as a brand (re-points the own-domain and mention signal). */
  brandDomain?: string
  scope?: string
  sampleMode: boolean
}

function citationsQuery(a: CitationsArgs) {
  const win = windowFor(a.dateRange, a.customDateRange)
  const page = a.page || 1
  const pageSize = a.pageSize || 10
  return queryOptions({
    queryKey: ['ai-citations', a.topicId || 'all', dayWindowKey(win), a.platform || 'all', a.searchQuery || '', page, pageSize,
      a.workspaceId ?? null, a.contentTypeFilter || 'all', a.sourceTypeFilter || 'all', !!a.includeAllPages,
      a.brandFilter || 'all', a.brandDomain || null, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<CitationsPayload & { error: null }> => {
      if (a.sampleMode) {
        return sample('ai-visibility.citations', {
          topicId: a.topicId, platform: a.platform, searchQuery: a.searchQuery, page, pageSize,
          contentTypeFilter: a.contentTypeFilter, sourceTypeFilter: a.sourceTypeFilter,
        })
      }
      if (!a.topicId || (a.topicId === 'all' && !a.workspaceId)) return { data: [], metrics: null, pagination: null, error: null }
      const params = new URLSearchParams({ topic_id: a.topicId, ...win, model: a.platform, page: String(page), page_size: String(pageSize) })
      if (a.workspaceId) params.append('workspace_id', a.workspaceId)
      if (a.searchQuery) params.append('search', a.searchQuery)
      if (a.contentTypeFilter && a.contentTypeFilter !== 'all') params.append('content_type', a.contentTypeFilter)
      if (a.sourceTypeFilter && a.sourceTypeFilter !== 'all') params.append('source_type', a.sourceTypeFilter)
      if (a.includeAllPages) params.append('include_all_pages', 'true')
      if (a.brandFilter && a.brandFilter !== 'all') params.append('brand_filter', a.brandFilter)
      if (a.brandDomain) params.append('brand_domain', a.brandDomain)
      appendPromptScope(params, a.scope)
      const data = await getJson<{ citations?: CitationsPayload['data']; metrics?: CitationsPayload['metrics']; pagination?: CitationsPayload['pagination'] }>(`/api/ai-visibility/citations?${params}`, { signal })
      return { data: data.citations || [], metrics: data.metrics || null, pagination: data.pagination || null, error: null }
    },
    enabled: a.sampleMode || !!a.topicId,
    staleTime: 10 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData,
  })
}

/** `a.scope` overrides the page's prompt filters (one prompt's drawer passes its own). */
export function useCitations(a: Omit<CitationsArgs, 'sampleMode'>, enabled = true) {
  const sampleMode = useSampleMode()
  const pageScope = usePromptScope(a.workspaceId)
  const q = citationsQuery({ ...a, scope: a.scope ?? pageScope, sampleMode: sampleMode })
  return useQuery({ ...q, enabled: enabled && q.enabled !== false })
}

/**
 * The Citations tab's one payload: every domain (up to 1,000) with its daily series and pages, for
 * the charts, the metrics and the table alike. Group-by, ownership and search are answered from it
 * in the browser.
 */
export const CITATIONS_TAB_PAGE_SIZE = 1000

export function citationsTabQuery(a: Omit<CitationsArgs, 'page' | 'pageSize' | 'includeAllPages' | 'brandFilter' | 'searchQuery'>) {
  return citationsQuery({ ...a, page: 1, pageSize: CITATIONS_TAB_PAGE_SIZE, includeAllPages: true })
}
