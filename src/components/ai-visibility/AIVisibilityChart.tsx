'use client'

import React, { useMemo, useState } from 'react'
import { format, parseISO, startOfWeek, startOfMonth, endOfWeek, subDays, isWithinInterval } from 'date-fns'
import { InfoTip } from '@/components/ui/info-tip'
import { Delta } from '@/components/ui/delta'
import { MetricChart, type MetricDef } from '@/components/ui/charts/metric-chart'
import { type Grain, niceMax } from '@/components/ui/charts/format'

interface TrendData {
  date: string
  visibilityScore: number
  mentionRate: number
  sentiment: number | null
  avgPosition?: number | null
  shareOfVoice?: number
  // Raw counts, so a week or month is weighted rather than averaged.
  totalExecutions?: number
  brandMentions?: number
  sentimentCount?: number
  sentimentSum?: number
  rankCount?: number
  rankSum?: number
  // Share of voice is not additive: a bucket is its brand mentions over all brand mentions.
  sovBrandMentions?: number
  sovTotalMentions?: number
}

interface AIVisibilityChartProps {
  data: TrendData[]
  /** The wider series the previous period is read from. */
  allData?: TrendData[]
  overallMetrics?: {
    avg_sentiment?: number | null
    avg_brand_rank?: number | null
    visibility_score?: number
    share_of_voice?: number
  }
}

type TimeAggregation = Grain

/** What each headline number means, shown on its (i). */
const METRIC_HELP: Record<string, { title: string; body: string; formulaLabel: string; formula: string }> = {
  visibility: {
    title: 'Visibility Score',
    body: 'Measures how often your brand appears in AI responses relative to all prompt executions.',
    formulaLabel: 'Formula',
    formula: '(Executions with Brand Mention / Total Executions) × 100',
  },
  sov: {
    title: 'Share of Voice',
    body: "Your brand's share of all brand mentions across AI responses in this period.",
    formulaLabel: 'Formula',
    formula: '(Your Brand Mentions / All Brand Mentions) × 100',
  },
  sentiment: {
    title: 'Avg Sentiment',
    body: 'Average sentiment score (0-100) across all brand mentions in AI responses.',
    formulaLabel: 'Scale',
    formula: '0-33: Negative | 34-66: Neutral | 67-100: Positive',
  },
  position: {
    title: 'Avg Position',
    body: 'Average position where your brand appears in AI responses (1 = first mention).',
    formulaLabel: 'Note',
    formula: 'Lower positions are more valuable as users read top to bottom.',
  },
}

export function AIVisibilityChart({ data, allData, overallMetrics }: AIVisibilityChartProps) {
  const [timeAggregation, setTimeAggregation] = useState<TimeAggregation>('daily')

  // The same length of time just before the current series, for the change beside each number.
  const previousPeriodData = useMemo((): TrendData[] => {
    if (!allData || allData.length === 0) return []

    const currentDates = data.map(d => parseISO(d.date)).sort((a, b) => a.getTime() - b.getTime())
    if (currentDates.length === 0) return []

    const currentStart = currentDates[0]
    const currentEnd = currentDates[currentDates.length - 1]
    const periodLength = Math.ceil((currentEnd.getTime() - currentStart.getTime()) / (1000 * 60 * 60 * 24))

    const previousEnd = subDays(currentStart, 1)
    const previousStart = subDays(previousEnd, periodLength)

    return allData.filter(d => isWithinInterval(parseISO(d.date), { start: previousStart, end: previousEnd }))
  }, [data, allData])

  const aggregatedData = useMemo(() => {
    if (data.length === 0) return []

    if (timeAggregation === 'daily') {
      // A copy: `data` is the React Query cache's own array, which must not be reordered in place.
      return [...data]
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .map(d => ({
        ...d,
        formattedDate: format(parseISO(d.date), 'MMM dd'),
      }))
    }

    const groups = new Map<string, TrendData[]>()
    
    data.forEach(item => {
      const date = parseISO(item.date)
      let key: string
      
      if (timeAggregation === 'weekly') {
        const weekStart = startOfWeek(date)
        key = format(weekStart, 'yyyy-MM-dd')
      } else {
        const monthStart = startOfMonth(date)
        key = format(monthStart, 'yyyy-MM-dd')
      }
      
      if (!groups.has(key)) {
        groups.set(key, [])
      }
      groups.get(key)!.push(item)
    })

    // Each bucket is re-derived from the raw counts, never by averaging the daily percentages.
    return Array.from(groups.entries()).map(([key, items]) => {
      const date = parseISO(key)
      
      const totalExecutions = items.reduce((sum, d) => sum + (d.totalExecutions || 0), 0)
      const totalMentions = items.reduce((sum, d) => sum + (d.brandMentions || 0), 0)
      
      const totalSentimentSum = items.reduce((sum, d) => sum + (d.sentimentSum || 0), 0)
      const totalSentimentCount = items.reduce((sum, d) => sum + (d.sentimentCount || 0), 0)
      
      const totalRankSum = items.reduce((sum, d) => sum + (d.rankSum || 0), 0)
      const totalRankCount = items.reduce((sum, d) => sum + (d.rankCount || 0), 0)

      // SOV is non-additive: weight by mentions (sum brand / sum all-brand)
      const totalSovBrand = items.reduce((sum, d) => sum + (d.sovBrandMentions || 0), 0)
      const totalSovAll = items.reduce((sum, d) => sum + (d.sovTotalMentions || 0), 0)

      return {
        date: key,
        formattedDate: timeAggregation === 'weekly' 
          ? `${format(date, 'MMM dd')} - ${format(endOfWeek(date), 'MMM dd')}`
          : format(date, 'MMM yyyy'),
        visibilityScore: totalExecutions > 0 
          ? Math.round((totalMentions / totalExecutions) * 100)
          : 0,
        mentionRate: totalExecutions > 0 
          ? Math.round((totalMentions / totalExecutions) * 100)
          : 0,
        sentiment: totalSentimentCount > 0
          ? totalSentimentSum / totalSentimentCount
          : null,
        avgPosition: totalRankCount > 0
          ? totalRankSum / totalRankCount
          : undefined,
        shareOfVoice: totalSovAll > 0
          ? Math.round((totalSovBrand / totalSovAll) * 1000) / 10
          : 0,
        totalExecutions,
        brandMentions: totalMentions,
        sentimentCount: totalSentimentCount,
        sentimentSum: totalSentimentSum,
        rankCount: totalRankCount,
        rankSum: totalRankSum,
        sovBrandMentions: totalSovBrand,
        sovTotalMentions: totalSovAll,
      }
    }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  }, [data, timeAggregation])

  const metrics = useMemo(() => {
    /*
     * No runs in the period is not a score of zero. Printing "0.0%" here read as though the brand
     * had been measured and lost, so the cells carry the app's muted placeholder instead and the
     * numbers only appear once there is something to count.
     */
    if (data.length === 0) {
      return [
        { key: 'visibility', label: 'Visibility Score', value: '–', change: null },
        { key: 'sov', label: 'Share of Voice', value: '–', change: null },
        { key: 'sentiment', label: 'Avg Sentiment', value: '–', change: null },
        { key: 'position', label: 'Avg Position', value: '–', change: null },
      ]
    }

    // The period's exact figures when the route sends them; otherwise derived from the daily points.
    const avgVisibility = overallMetrics?.visibility_score ?? (data.reduce((sum, d) => sum + d.visibilityScore, 0) / data.length)
    const avgSentiment = overallMetrics?.avg_sentiment ?? (() => {
      const sentimentData = data.filter(d => d.sentiment !== null)
      return sentimentData.length > 0 
        ? sentimentData.reduce((sum, d) => sum + (d.sentiment || 0), 0) / sentimentData.length
        : 0
    })()
    const avgPosition = overallMetrics?.avg_brand_rank ?? (() => {
      const positionData = data.filter(d => d.avgPosition !== undefined)
      return positionData.length > 0
        ? positionData.reduce((sum, d) => sum + (d.avgPosition || 0), 0) / positionData.length
        : 0
    })()
      // Share of voice, when not sent, weights each day by its mentions.
    const avgSov = overallMetrics?.share_of_voice ?? (() => {
      const brand = data.reduce((sum, d) => sum + (d.sovBrandMentions || 0), 0)
      const all = data.reduce((sum, d) => sum + (d.sovTotalMentions || 0), 0)
      return all > 0 ? (brand / all) * 100 : 0
    })()

    let visibilityChange: number | null = null
    let sentimentChange: number | null = null
    let positionChange: number | null = null
    let sovChange: number | null = null

    if (previousPeriodData.length > 0) {
      const prevAvgVisibility = previousPeriodData.reduce((sum, d) => sum + d.visibilityScore, 0) / previousPeriodData.length
      const prevSovBrand = previousPeriodData.reduce((sum, d) => sum + (d.sovBrandMentions || 0), 0)
      const prevSovAll = previousPeriodData.reduce((sum, d) => sum + (d.sovTotalMentions || 0), 0)
      const prevAvgSov = prevSovAll > 0 ? (prevSovBrand / prevSovAll) * 100 : 0
      if (prevAvgSov > 0) {
        sovChange = ((avgSov - prevAvgSov) / prevAvgSov) * 100
      }
      const prevSentimentData = previousPeriodData.filter(d => d.sentiment !== null)
      const prevAvgSentiment = prevSentimentData.length > 0
        ? prevSentimentData.reduce((sum, d) => sum + (d.sentiment || 0), 0) / prevSentimentData.length
        : 0
      const prevPositionData = previousPeriodData.filter(d => d.avgPosition !== undefined)
      const prevAvgPosition = prevPositionData.length > 0
        ? prevPositionData.reduce((sum, d) => sum + (d.avgPosition || 0), 0) / prevPositionData.length
        : 0

      if (prevAvgVisibility > 0) {
        visibilityChange = ((avgVisibility - prevAvgVisibility) / prevAvgVisibility) * 100
      }
      if (prevAvgSentiment !== 0 && avgSentiment !== null) {
        sentimentChange = ((avgSentiment - prevAvgSentiment) / Math.abs(prevAvgSentiment)) * 100
      }
      if (prevAvgPosition > 0 && avgPosition !== undefined) {
        positionChange = ((prevAvgPosition - avgPosition) / prevAvgPosition) * 100  // a lower rank is better
      }
    }

    return [
      {
        key: 'visibility',
        label: 'Visibility Score',
        value: `${avgVisibility.toFixed(1)}%`,
        change: visibilityChange },
      {
        key: 'sov',
        label: 'Share of Voice',
        value: `${avgSov.toFixed(1)}%`,
        change: sovChange },
      {
        key: 'sentiment',
        label: 'Avg Sentiment',
        value: `${Math.round(avgSentiment)}`,
        change: sentimentChange },
      { 
        key: 'position', 
        label: 'Avg Position', 
        // No rank recorded is not rank zero, so the cell shows the same placeholder as an empty period.
        value: avgPosition > 0 ? `#${avgPosition.toFixed(1)}` : '–',
        change: positionChange },
    ]
  }, [data, previousPeriodData, overallMetrics])

  const chartData = useMemo(() => {
    return aggregatedData.map(d => ({
      date: d.formattedDate,
      visibility: d.visibilityScore,
      sov: d.shareOfVoice ?? 0,
      sentiment: d.sentiment,
      position: d.avgPosition || d.mentionRate,
    }))
  }, [aggregatedData])

  const defs: MetricDef[] = metrics.map((m) => {
    const help = METRIC_HELP[m.key]
    return {
      key: m.key,
      label: m.label,
      value: m.value,
      delta: <Delta value={m.change} suffix="%" decimals={0} />,
      info: <InfoTip title={help.title} formula={help.formula} formulaLabel={help.formulaLabel}>{help.body}</InfoTip>,
      // Percentages share an axis; the 0-100 score and the rank (reversed) take their own.
      axis: m.key === 'position' ? 'rank' : m.key === 'sentiment' ? 'score' : 'pct',
      format: m.key === 'position' ? 'position' : m.key === 'sentiment' ? 'decimal' : 'percent',
    }
  })

  return (
    <MetricChart
      metrics={defs}
      data={chartData}
      defaultSelected={['visibility']}
      // Days with answers but only zeroes are drawn empty: the brand was asked about and not named.
      empty={chartData.length ? 'Not mentioned in any AI answer in this period' : undefined}
      axes={[
        { id: 'pct', format: 'percent', domain: [0, niceMax] },
        { id: 'rank', format: 'position', reversed: true, domain: [0, 'auto'] },
        { id: 'score', format: 'decimal', domain: [0, niceMax] },
      ]}
      grain={{ value: timeAggregation, onChange: setTimeAggregation }}
    />
  )
}
