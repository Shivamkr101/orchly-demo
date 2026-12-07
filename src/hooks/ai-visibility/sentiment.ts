/**
 * Sentiment over the tracked prompts, and the bucketing the charts use.
 */
import { useQuery, keepPreviousData, queryOptions } from '@tanstack/react-query'
import { startOfMonth, startOfWeek, parseISO, format } from 'date-fns'

import { useSampleMode } from '@/lib/edition/sample'

import { appendPromptScope } from '@/stores/prompt-tag-filter-store'
import { getJson } from '@/lib/http'

import { sample } from '@/lib/edition/sample'
import { windowFor, dayWindowKey, usePromptScope, type MaybeRange } from './shared'
/** One answer-counted sentiment reading: positive 100, neutral 50, negative 0, averaged. */
export interface SentimentCounts { answers: number; positive: number; neutral: number; negative: number; score: number | null }
export interface SentimentOverview {
  summary: SentimentCounts
  timeseries: (SentimentCounts & { date: string })[]
  brands: (SentimentCounts & { brandId: string; name: string; domain: string | null; isOwn: boolean })[]
}

export interface SentimentArgs {
  workspaceId: string
  topicId: string
  dateRange: string
  customDateRange?: MaybeRange
  platform: string
  /** A brand JSON {name, domain}. */
  brand: string
  scope?: string
  sampleMode: boolean
}

/** Daily points always; a weekly or monthly chart buckets them in the browser (bucketSentiment). */
export function sentimentQuery(a: SentimentArgs) {
  const win = windowFor(a.dateRange, a.customDateRange)
  return queryOptions({
    queryKey: ['ai-sentiment', a.workspaceId, a.topicId, dayWindowKey(win), a.platform, a.brand, a.scope || null, a.sampleMode],
    queryFn: async ({ signal }): Promise<SentimentOverview | null> => {
      if (a.sampleMode) return sample('ai-visibility.sentiment')
      if (!a.workspaceId) return null
      const params = new URLSearchParams({ workspace_id: a.workspaceId, topic_id: a.topicId, granularity: 'day', date_from: win.start_date, date_to: win.end_date })
      if (a.platform !== 'all') params.append('model', a.platform)
      appendPromptScope(params, a.scope)
      if (a.brand && a.brand !== 'all') {
        try {
          const b = JSON.parse(a.brand)
          if (b.domain) params.append('brand_domain', b.domain)
          if (b.name) params.append('brand_name', b.name)
        } catch {
          params.append('brand_name', a.brand)
        }
      }
      return getJson<SentimentOverview>(`/api/ai-visibility/sentiment/overview?${params.toString()}`, { signal })
    },
    enabled: a.sampleMode || (!!a.workspaceId && !!a.brand),
    staleTime: 10 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData,
  })
}

/**
 * Daily sentiment points bucketed by week (Monday start) or month, as the sentiment pipe buckets
 * them: counts add up, and the score is re-derived from the summed labels (positive 100, neutral 50).
 */
export function bucketSentiment<T extends SentimentCounts & { date: string }>(series: T[], grain: 'daily' | 'weekly' | 'monthly'): (SentimentCounts & { date: string })[] {
  if (grain === 'daily') return series
  const m = new Map<string, SentimentCounts & { date: string }>()
  for (const p of series) {
    const d = parseISO(p.date)
    const key = grain === 'weekly' ? format(startOfWeek(d, { weekStartsOn: 1 }), 'yyyy-MM-dd') : format(startOfMonth(d), 'yyyy-MM-01')
    const e = m.get(key) ?? { date: key, answers: 0, positive: 0, neutral: 0, negative: 0, score: null }
    e.answers += p.answers || 0; e.positive += p.positive || 0; e.neutral += p.neutral || 0; e.negative += p.negative || 0
    m.set(key, e)
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date)).map((e) => {
    const n = e.positive + e.neutral + e.negative
    return { ...e, score: n ? Math.round(((e.positive * 100 + e.neutral * 50) / n) * 10) / 10 : null }
  })
}

export function useSentiment(a: Omit<SentimentArgs, 'sampleMode' | 'scope'>) {
  const sampleMode = useSampleMode()
  const scope = usePromptScope(a.workspaceId)
  return useQuery(sentimentQuery({ ...a, scope, sampleMode: sampleMode }))
}
