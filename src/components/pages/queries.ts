'use client'

/**
 * Page 360's reads as query options, outside the views, so the table can prefetch the next page and a
 * drawer on hover without loading the drawer's code. Keys start with 'pages' / 'page-detail', which the
 * session cache persists, so a reload paints the last table at once.
 */
import type { PageDetail, SeriesPoint } from '@/lib/pages/detail'
import type { PagesResponse } from '@/lib/pages/fields'
import { getJson } from '@/lib/http'
import { sample } from '@/lib/edition/sample'

/** The table: `apiQuery` is the full /api/pages query string for one view. */
export function pagesQuery(apiQuery: string, sampleMode: boolean) {
  return {
    queryKey: ['pages', apiQuery, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<PagesResponse> => (sampleMode
      ? sample<PagesResponse>('pages.table', apiQuery)
      : getJson<PagesResponse>(`/api/pages?${apiQuery}`, { signal })),
    staleTime: 60_000,
  }
}

/** The folder filter's options for a period. */
export function pagesFoldersQuery(slug: string, periodQuery: string, sampleMode: boolean) {
  return {
    queryKey: ['pages-folders', slug, periodQuery, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<{ folder: string; pages: number }[]> => {
      if (sampleMode) return sample('pages.folders', periodQuery)
      const body = await getJson<{ folders: { folder: string; pages: number }[] }>(`/api/pages/folders?workspace=${encodeURIComponent(slug)}&${periodQuery}`, { signal })
      return body.folders ?? []
    },
    staleTime: 5 * 60_000,
  }
}

const detailQs = (slug: string, path: string, periodQuery: string) =>
  `workspace=${encodeURIComponent(slug)}&path=${encodeURIComponent(path)}&${periodQuery}`

/** One page's drawer payload, with its daily chart. */
export function pageDetailQuery(slug: string, path: string, periodQuery: string, sampleMode: boolean) {
  const qs = detailQs(slug, path, periodQuery)
  return {
    queryKey: ['page-detail', slug, path, periodQuery, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<PageDetail> => (sampleMode
      ? sample<PageDetail>('pages.detail', `${qs}&granularity=day`)
      : getJson<PageDetail>(`/api/pages/page?${qs}`, { signal })),
    staleTime: 60_000,
  }
}

/** One page's chart at a weekly or monthly grain (the daily one comes with the payload). */
export function pageSeriesQuery(slug: string, path: string, periodQuery: string, granularity: 'week' | 'month', sampleMode: boolean) {
  const qs = `${detailQs(slug, path, periodQuery)}&granularity=${granularity}`
  return {
    queryKey: ['page-detail-series', slug, path, periodQuery, granularity, sampleMode] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<SeriesPoint[]> => (sampleMode
      ? sample<SeriesPoint[]>('pages.series', qs)
      : (await getJson<{ series: SeriesPoint[] }>(`/api/pages/page/series?${qs}`, { signal })).series),
    staleTime: 60_000,
  }
}
