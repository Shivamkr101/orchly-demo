/**
 * The citation source drawer's queries, in their own module so a row hover can warm the drawer
 * without loading the drawer (and its markdown renderer) itself.
 */
import { queryOptions } from '@tanstack/react-query'
import { appendPromptScope } from '@/stores/prompt-tag-filter-store'
import { sample } from '@/lib/edition/sample'
import type { AnswerBrand, AnswerSummary } from '../ResponseDetailDrawer'

export const SOURCE_RESPONSES_PER_PAGE = 25 // responses per page (paginate by response; group by prompt in one table)
const RPP = SOURCE_RESPONSES_PER_PAGE

/** One answer that cited the source; a page keeps a prompt's answers consecutive. */
export interface SourceResponse extends AnswerSummary {
  prompt_id: string
  brand_cited?: boolean | null
  detected_brands?: AnswerBrand[] | null
}

/** The /api/ai-visibility/citations/source payload (and its sample answer). */
export interface CitationSourcePayload {
  header?: {
    title?: string | null
    sourceType?: string
    contentType?: string
    citations?: number
    citationShare?: number
    prompts?: number
    firstSeen?: string | null
    lastSeen?: string | null
    isOwnDomain?: boolean
  }
  shareSeries?: { date: string; share: number; citations?: number; cited?: number; total?: number }[]
  pages?: { url: string; title?: string | null; contentType?: string; usedPct: number }[]
  platforms?: { platform: string; count: number }[]
  responsesTotal?: number
}

export interface SourceArgs {
  domain: string | null; url?: string | null; workspaceId?: string; topicId?: string | null
  dateRange: { start_date: string; end_date: string }; platform?: string; scope?: string; sampleMode: boolean
}

function sourceParams(a: SourceArgs) {
  const p = new URLSearchParams({ domain: a.domain || '', workspace_id: a.workspaceId || '', start_date: a.dateRange.start_date, end_date: a.dateRange.end_date })
  if (a.url) p.set('url', a.url)
  if (a.topicId && a.topicId !== 'all') p.set('topic_id', a.topicId)
  if (a.platform && a.platform !== 'all') p.set('model', a.platform)
  appendPromptScope(p, a.scope)
  return p
}

const sourceKey = (a: SourceArgs) =>
  [a.workspaceId ?? null, a.domain, a.url ?? null, a.topicId || 'all', a.platform || 'all', a.dateRange.start_date, a.dateRange.end_date, a.scope || null, a.sampleMode] as const

/** A cited source's header, share series, pages and platforms. Shared by the drawer and row-hover prefetch. */
export function citationSourceQuery(a: SourceArgs) {
  return queryOptions({
    queryKey: ['citations-source', ...sourceKey(a)],
    queryFn: async ({ signal }): Promise<CitationSourcePayload> => {
      if (a.sampleMode) return sample('ai-visibility.citationSource', a.domain!, a.url, a.dateRange.start_date, a.dateRange.end_date)
      const r = await fetch(`/api/ai-visibility/citations/source?${sourceParams(a)}`, { signal })
      if (!r.ok) throw new Error('Failed to load the source')
      return r.json()
    },
    enabled: !!a.domain && (a.sampleMode || !!a.workspaceId),
    staleTime: 10 * 60 * 1000,
  })
}

/** One page of the answers that cited the source (server-paginated, independent of the header). */
export function citationSourceResponsesQuery(a: SourceArgs, page: number) {
  return queryOptions({
    queryKey: ['citations-source-responses', ...sourceKey(a), page],
    queryFn: async ({ signal }): Promise<{ responses: SourceResponse[]; total: number }> => {
      if (a.sampleMode) {
        const d = await sample<{ responses: SourceResponse[]; responsesTotal: number }>('ai-visibility.citationSource', a.domain!, a.url, a.dateRange.start_date, a.dateRange.end_date)
        return { responses: d.responses.slice((page - 1) * RPP, page * RPP), total: d.responsesTotal }
      }
      const p = sourceParams(a); p.set('view', 'responses'); p.set('responses_page', String(page))
      const r = await fetch(`/api/ai-visibility/citations/source?${p}`, { signal })
      if (!r.ok) throw new Error('Failed to load the responses')
      const d = await r.json()
      return { responses: d.responses || [], total: d.responsesTotal || 0 }
    },
    enabled: !!a.domain && (a.sampleMode || !!a.workspaceId),
    staleTime: 10 * 60 * 1000,
    // Paging keeps the current rows until the next page lands; another source starts empty.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === a.domain && prevQuery?.queryKey[3] === (a.url ?? null) ? prev : undefined),
  })
}

