'use client'

/**
 * The Indexing tab's two main reads, as query options. They live outside the view so the sub-tab
 * bar can start them on hover without loading the view's code.
 */
import { sample } from '@/lib/edition/sample'
import { getJson } from '@/lib/http'

export type SortDir = 'asc' | 'desc'

export interface SummaryRow { coverage_state: string; count: number }
export interface SectionRow { section: string; total: number; indexed: number; notIndexed: number; states: Record<string, number> }
export interface IndexingResponse { summary: SummaryRow[]; timeseries: TsRow[]; sections: SectionRow[] | null }
interface TsRow { date: string; coverage_state: string; count: number }
export interface PageRow {
  page_url: string; page_title: string | null;
  /** Search impressions over the chart's period; null when they could not be read. */
  impressions?: number | null; coverage_state: string | null; verdict: string | null
  indexing_status: string | null; robots_state: string | null; page_fetch_state: string | null
  google_canonical: string | null; user_canonical: string | null; crawled_as: string | null; is_mobile_friendly: boolean | null
  last_crawled_at: string | null; last_inspected_at: string | null
  rich_result_types: string[] | null; rich_results_verdict: string | null; inspection_result_link: string | null
  sitemaps: string[] | null; referring_urls: string[] | null
}

/** How the Indexing tab first opens. */
export const DEFAULT_INDEXING_VIEW = {
  range: '30d',
  // Most-seen pages first: a coverage problem matters in proportion to the searches it costs.
  sort: { col: 'impressions', dir: 'desc' as SortDir },
  pageSize: 25,
}

/** Summary, chart series and the by-section rollup: one cached read (the tab's totals come from the summary). */
export function gscIndexingQuery(workspaceSlug: string, range: string, sampleMode: boolean) {
  return {
    queryKey: ['gsc-indexing', workspaceSlug, range, sampleMode] as const,
    queryFn: (): Promise<IndexingResponse> => (sampleMode
      ? sample('organic.indexing')
      : getJson(`/api/organic/gsc/indexing?workspace=${workspaceSlug}&range=${range}`, { fresh: true })),
  }
}

export function gscIndexingPagesQuery(
  workspaceSlug: string,
  v: { statusFilter: string | null; sort: { col: string; dir: SortDir }; page: number; pageSize: number; range: string },
  sampleMode: boolean,
) {
  const { statusFilter, sort, page, pageSize, range } = v
  return {
    // pageSize is part of the key: without it a size change served the previous size's page.
    queryKey: ['gsc-indexing-pages', workspaceSlug, statusFilter, sort, page, pageSize, range, sampleMode] as const,
    queryFn: async (): Promise<{ rows: PageRow[]; hasMore: boolean; total?: number }> => {
      if (sampleMode) return sample('organic.indexingPages', page, pageSize, statusFilter, sort)
      return getJson(`/api/organic/gsc/indexing/pages?workspace=${workspaceSlug}&limit=${pageSize}&offset=${page * pageSize}&sort=${sort.col}&dir=${sort.dir}&range=${range}${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`, { fresh: true })
    },
  }
}

/**
 * The pages table's total, from the coverage summary instead of a count per page turn: every URL, or
 * the chosen state's count. Never less than what the pages already shown prove exists.
 */
export function indexingTotal(summary: SummaryRow[] | undefined, statusFilter: string | null, page: number, pageSize: number, got: { rows: unknown[]; hasMore: boolean; total?: number } | undefined): number {
  if (got?.total != null) return got.total
  const fromSummary = (summary ?? []).reduce((n, r) => n + (statusFilter == null || r.coverage_state === statusFilter ? r.count : 0), 0)
  const seen = page * pageSize + (got?.rows.length ?? 0) + (got?.hasMore ? 1 : 0)
  return Math.max(fromSummary, seen)
}
