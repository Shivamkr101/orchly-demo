'use client'
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline'

import React, { useEffect, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { CheckboxField } from '@/components/ui/checkbox'
import { Delta } from '@/components/ui/delta'
import { InfoTip } from '@/components/ui/info-tip'
import { MetricChart, ReferenceLine, type ChartAxis, type Grain, type MetricDef, type ValueFormat } from '@/components/ui/charts'
import { GOOGLE_ALGORITHM_UPDATES, algoColor, type AlgoUpdate } from '@/lib/seo/google-algorithm-updates'
import { visibleMetrics, defaultSelected, fmtMetric, chartValue, metricSource, type MetricDef as OrganicMetric, type Platform, type MetricKey } from './metrics'
import { useOrganicKpis, useOrganicTimeseries, type OrganicFilters } from './useOrganicData'
import { METRIC_INFO } from '../shared/columnInfo'

/** The chart's grain names against the API's. */
const GRAIN_TO_API: Record<Grain, 'day' | 'week' | 'month'> = { daily: 'day', weekly: 'week', monthly: 'month' }

/** A metric's chart format, from its kind (CTR is plotted scaled to %). */
const formatOf = (m: OrganicMetric): ValueFormat => (m.kind === 'pct' ? 'percent' : m.kind === 'decimal' ? 'decimal' : m.kind === 'money' ? 'currency' : 'compact')

/** Coloured dot at the top of an algorithm-update reference line; recharts injects `viewBox`. The hover
 *  detail lives in the chart tooltip, since the SVG cannot be hovered through the tooltip layer. */
function AlgoMarkerLabel({ viewBox, update }: { viewBox?: { x: number; y: number }; update: AlgoUpdate }) {
  if (!viewBox) return null
  const { x, y } = viewBox
  return <circle cx={x} cy={y + 2} r={4} fill={algoColor(update.type)} stroke="var(--background)" strokeWidth={1.5} />
}

const bucketLabel = (b: string) => new Date(b).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export function OrganicMetricsChart({ platform, workspaceSlug, filters }: { platform: Platform; workspaceSlug: string; filters: OrganicFilters }) {
  const cards = visibleMetrics(platform)
  const [selected, setSelected] = useState<string[]>(defaultSelected(platform))
  const [grain, setGrain] = useState<Grain>('daily')
  const [showAlgo, setShowAlgo] = useState(false)

  // Reset plotted metrics when the platform changes (keys may no longer be available).
  useEffect(() => { setSelected(defaultSelected(platform)) }, [platform])

  const kpiQ = useOrganicKpis(platform, workspaceSlug, filters)
  const tsQ = useOrganicTimeseries(platform, workspaceSlug, filters, GRAIN_TO_API[grain])
  const kpis = kpiQ.data
  const tsData = tsQ.data
  // Skeletons only with nothing to show. A filter or grain change keeps the last numbers up, dimmed.
  const kpiLoading = kpiQ.isPending && !kpis
  const tsLoading = tsQ.isPending && !tsData
  const refreshing = kpiQ.isPlaceholderData || tsQ.isPlaceholderData

  const chartData = useMemo(() => (tsData?.series ?? []).map((p) => {
    const row: Record<string, string | number | null> = { date: bucketLabel(p.bucket) }
    for (const m of cards) {
      const v = p[m.key]
      row[m.key] = chartValue(m, typeof v === 'number' ? v : null)
    }
    return row
  }), [tsData, cards])

  // Map each Google update within the visible window to the bucket it falls in (so the dashed marker lands
  // on a real X-axis category). Snaps an update to the last bucket at or before its rollout-start date.
  const algoMarkers = useMemo(() => {
    if (!showAlgo) return [] as { x: string; update: AlgoUpdate }[]
    const series = tsData?.series ?? []
    if (series.length < 2) return []
    const buckets = series.map((p) => ({ t: new Date(p.bucket).getTime(), label: bucketLabel(p.bucket) }))
    const first = buckets[0].t, last = buckets[buckets.length - 1].t
    const out: { x: string; update: AlgoUpdate }[] = []
    for (const u of GOOGLE_ALGORITHM_UPDATES) {
      const ut = new Date(u.date).getTime()
      if (ut < first || ut > last) continue
      let chosen = buckets[0]
      for (const b of buckets) { if (b.t <= ut) chosen = b; else break }
      out.push({ x: chosen.label, update: u })
    }
    return out
  }, [showAlgo, tsData])

  // label → updates, so the chart tooltip can surface the update when its bucket is hovered.
  const markerByLabel = useMemo(() => {
    const m: Record<string, AlgoUpdate[]> = {}
    for (const mk of algoMarkers) (m[mk.x] ||= []).push(mk.update)
    return m
  }, [algoMarkers])

  const metrics: MetricDef[] = cards.map((m) => {
    const k = kpis?.[m.key]
    const change = k?.change ?? null
    const source = metricSource(m, platform)
    // Same copy the table headers use, so a metric means one thing across the page.
    const rawInfo = METRIC_INFO[m.key]
    const info = typeof rawInfo === 'string' ? { body: rawInfo } : rawInfo
    return {
      key: m.key,
      label: m.label,
      // Which product reported this number, so a mixed GSC + GA4 row is never ambiguous.
      // eslint-disable-next-line @next/next/no-img-element
      leading: <img src={source.logo} alt={source.label} title={source.label} className="size-3.5 shrink-0 object-contain" />,
      info: info && <InfoTip title={m.label} formula={info.formula}>{info.body}</InfoTip>,
      value: fmtMetric(m, k?.value),
      delta: change !== null && Math.abs(change) >= 0.1 && <Delta value={change} decimals={0} suffix="%" />,
      format: formatOf(m),
      // Each metric scales on its own axis: clicks in tens beside impressions in thousands.
      axis: m.key,
    }
  })
  const axes: ChartAxis[] = cards.map((m) => ({ id: m.key, format: formatOf(m), reversed: m.reversed }))

  return (
    <div className={cn('transition-opacity duration-150', refreshing && 'opacity-60')} aria-busy={refreshing || undefined}>
    <MetricChart
      metrics={metrics}
      data={chartData}
      axes={axes}
      selected={selected}
      onSelectedChange={setSelected}
      max={4}
      columns={5}
      statsLoading={kpiLoading}
      loading={tsLoading}
      defaultType="area"
      grain={{ value: grain, onChange: setGrain }}
      toolbar={
        <span title="Mark Google algorithm update dates on the chart">
          <CheckboxField
            size="sm"
            checked={showAlgo}
            onCheckedChange={setShowAlgo}
            icon={<img src="/provider-logos/google.png" alt="" />}
            label="Algo updates"
          />
        </span>
      }
      tooltipExtra={(x) => {
        const updates = markerByLabel[x as string] || []
        if (!updates.length) return null
        return (
          <div className="mt-1.5 space-y-1 border-t border-border pt-1.5">
            {updates.map((u) => (
              <div key={u.name} className="flex items-center gap-1.5">
                <span className="w-2.5 shrink-0 border-t-2 border-dashed" style={{ borderColor: algoColor(u.type) }} />
                <span className="text-foreground-secondary">{u.name}</span>
              </div>
            ))}
          </div>
        )
      }}
      footer={
        showAlgo && (algoMarkers.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground-secondary">Google updates:</span>
            {algoMarkers.map((mk, i) => (
              <span key={i} className="inline-flex items-center gap-1.5">
                <span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: algoColor(mk.update.type) }} />
                {mk.update.url ? (
                  <a href={mk.update.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-foreground-secondary hover:text-interactive hover:underline">
                    {mk.update.name}<ArrowTopRightOnSquareIcon className="size-3" />
                  </a>
                ) : (
                  mk.update.name
                )}
              </span>
            ))}
          </div>
        ) : !tsLoading && (
          <p className="mt-3 text-xs text-muted-foreground">No Google algorithm updates in this date range.</p>
        ))
      }
    >
      {selected[0] && algoMarkers.map((mk, i) => (
        <ReferenceLine key={`algo-${i}`} x={mk.x} yAxisId={selected[0] as MetricKey} stroke={algoColor(mk.update.type)} strokeDasharray="4 3" strokeWidth={1.5} ifOverflow="extendDomain" label={<AlgoMarkerLabel update={mk.update} />} />
      ))}
    </MetricChart>
    </div>
  )
}
