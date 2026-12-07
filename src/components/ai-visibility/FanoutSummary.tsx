'use client'

import React, { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format, parseISO, startOfWeek, startOfMonth } from 'date-fns'
import { useSampleMode } from '@/lib/edition/sample'
import { usePromptScope } from '@/hooks/useAIVisibilityData'
import { fanoutSummaryQuery, type FanoutMetricKey } from './fanout-queries'
import { Refreshing } from './refreshing'
import { InfoTip } from '@/components/ui/info-tip'
import { Delta } from '@/components/ui/delta'
import { MetricChart, type MetricDef } from '@/components/ui/charts/metric-chart'
import type { Grain } from '@/components/ui/charts/format'

type TimeAggregation = Grain
type MetricKey = FanoutMetricKey

const METRIC_HELP: Record<MetricKey, { title: string; body: string; formula?: string }> = {
  unique_queries: {
    title: 'Unique Queries',
    body: 'How many different web searches the models ran while answering your prompts. The same phrase searched in fifty answers counts once.',
  },
  occurrences: {
    title: 'Total Searches',
    body: 'Every search performed across every answer in this period, repeats included. Rising volume against flat unique queries means the models are asking the same things more often.',
  },
  search_rate: {
    title: 'Search Rate',
    body: 'How often a model looked something up instead of answering from memory. Searched answers are the winnable ones, because a citation can only be earned where the model actually reads a page.',
    formula: '(Answers that Searched / Answers on Reporting Platforms) × 100',
  },
}

/**
 * Query Fanouts header: the Overview card pattern, a metric strip carrying period-on-period
 * change, a daily/weekly/monthly control, and areas for whichever metrics are ticked.
 *
 * Fan-out data records what a model searched for, not who it mentioned, so nothing here responds to
 * the brand picker. The per-query Visibility column in the table below is where the brand comes in.
 */
export function FanoutSummary({
  workspaceId, topicId, selectedPlatform, dateParams,
}: {
  workspaceId?: string
  topicId: string | null
  selectedPlatform: string
  dateParams: { start_date: string; end_date: string }
}) {
  const sampleMode = useSampleMode()
  const promptScope = usePromptScope(workspaceId)
  const [timeAggregation, setTimeAggregation] = useState<TimeAggregation>('daily')

  const { data, isLoading, isFetching, isPlaceholderData } = useQuery(fanoutSummaryQuery({
    workspaceId, topicId, platform: selectedPlatform, win: dateParams, scope: promptScope, sampleMode: sampleMode,
  }))
  const refreshing = isFetching && isPlaceholderData

  const metrics = useMemo(() => {
    const fmt = (n?: number) => (n == null ? '-' : n.toLocaleString())
    return ([
      { key: 'unique_queries', label: 'Unique Queries', value: fmt(data?.unique_queries) },
      { key: 'occurrences', label: 'Total Searches', value: fmt(data?.occurrences) },
      { key: 'search_rate', label: 'Search Rate', value: data?.search_rate != null ? `${data.search_rate}%` : '-' },
    ] as { key: MetricKey; label: string; value: string }[])
      .map((m) => ({ ...m, change: data?.changes?.[m.key] ?? null }))
  }, [data])

  /*
   * Weekly and monthly buckets are rolled up here rather than re-fetched. Searches and answers add
   * up; unique queries do NOT (the same query on Monday and Tuesday is one query in a weekly
   * bucket), so that series takes the peak day instead of a sum that would overcount.
   */
  const chartData = useMemo(() => {
    const points = data?.series || []
    const labelFor = (iso: string, monthly: boolean) => {
      try { return format(parseISO(iso), monthly ? 'MMM yyyy' : 'MMM dd') } catch { return iso }
    }

    if (timeAggregation === 'daily') {
      return points.map((p) => ({
        label: labelFor(p.date, false),
        unique_queries: p.unique_queries,
        occurrences: p.occurrences,
        search_rate: p.search_rate,
      }))
    }

    const buckets = new Map<string, { unique_queries: number; occurrences: number; executions: number; total: number }>()
    for (const p of points) {
      let key = p.date
      try {
        const d = parseISO(p.date)
        key = format(timeAggregation === 'weekly' ? startOfWeek(d, { weekStartsOn: 1 }) : startOfMonth(d), 'yyyy-MM-dd')
      } catch {}
      const b = buckets.get(key) || { unique_queries: 0, occurrences: 0, executions: 0, total: 0 }
      b.unique_queries = Math.max(b.unique_queries, p.unique_queries)
      b.occurrences += p.occurrences
      b.executions += p.executions
      b.total += p.total_executions
      buckets.set(key, b)
    }

    return [...buckets.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, b]) => ({
        label: labelFor(key, timeAggregation === 'monthly'),
        unique_queries: b.unique_queries,
        occurrences: b.occurrences,
        search_rate: b.total > 0 ? Math.round((b.executions / b.total) * 1000) / 10 : 0,
      }))
  }, [data, timeAggregation])

  const defs: MetricDef[] = metrics.map((metric) => {
    const help = METRIC_HELP[metric.key]
    return {
      key: metric.key,
      label: metric.label,
      value: metric.value,
      delta: <Delta value={metric.change} suffix="%" decimals={0} />,
      // A rate of 34 would vanish against counts in the hundreds, so percentages get their own axis.
      axis: metric.key === 'search_rate' ? 'rate' : 'count',
      format: metric.key === 'search_rate' ? 'percent' : 'integer',
      info: (
        <InfoTip
          title={help.title}
          formula={help.formula}
          note={metric.key === 'search_rate' && data?.search_rate_platforms?.length
            ? `Measured on ${data.search_rate_platforms.join(' and ')} only. The other platforms do not report the searches they run, so counting their answers here would measure your platform mix instead.`
            : undefined}
        >
          {help.body}
        </InfoTip>
      ),
    }
  })

  return (
    <Refreshing active={refreshing}>
    <MetricChart
      metrics={defs}
      data={chartData}
      xKey="label"
      defaultSelected={['unique_queries', 'occurrences']}
      // At least one metric stays ticked: an empty chart reads as broken rather than as a choice.
      min={1}
      axes={[{ id: 'count', format: 'integer', allowDecimals: false }, { id: 'rate', format: 'percent' }]}
      grain={{ value: timeAggregation, onChange: setTimeAggregation }}
      statsLoading={isLoading}
      loading={isLoading}
      empty="No fan-out activity in this period"
    />
    </Refreshing>
  )
}
