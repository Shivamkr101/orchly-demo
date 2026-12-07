'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/card'
import { ChartTypeToggle } from '@/components/ui/charts/chart-type-toggle'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Stat, StatGroup } from '@/components/ui/stat'
import { SeriesToggle } from './series-toggle'
import { useSeriesColors } from './use-series-colors'
import { TimeSeriesChart, type ChartAxis, type ChartSeries } from './cartesian'
import { GRAIN_OPTIONS, type Formatter, type Grain } from './format'
import type { ChartHeight } from './theme'

/*
 * The headline-numbers-over-a-trend widget: a row of stats, each one toggling its series in the
 * chart under it, with an area/bar switch and a daily/weekly/monthly grain.
 *
 *   <MetricChart
 *     metrics={[{ key: 'clicks', label: 'Clicks', value: '1.2K', delta: <Delta value={4} />, format: 'compact' }]}
 *     data={rows}                 // one row per bucket: { date, clicks, ... }
 *     defaultSelected={['clicks']}
 *     grain={{ value: grain, onChange: setGrain }}
 *   />
 *
 * Colour follows the metric, not the selection: a metric's colour is its slot in the list of metrics
 * passed here, so the first metric is blue and every metric keeps its colour whichever others are
 * switched on. A metric with a fixed meaning (sentiment's positive and negative) pins its own
 * `color` instead.
 *
 * The data and its aggregation stay with the caller; this draws what it is given.
 */

export interface MetricDef {
  key: string
  label: string
  /** The headline number, already formatted. */
  value: React.ReactNode
  /** A Delta, beside the value. */
  delta?: React.ReactNode
  /** The (i) body, or an <InfoTip>. */
  info?: React.ReactNode
  /** Before the label, after the series box (a source logo). */
  leading?: React.ReactNode
  /** Replaces the plain label (a metric picker). */
  labelNode?: React.ReactNode
  /** Tooltip format for the series. */
  format?: Formatter
  /** The y axis it is measured on; metrics sharing a unit share an axis. */
  axis?: string
  /** A fixed meaning colour (a status tone). Omitted: the colour of its selection slot. */
  color?: string
  /** This metric's own mark and stack (parts of a total as stacked bars under a score's area). */
  mark?: 'area' | 'line' | 'bar'
  stack?: string
}

export interface MetricChartProps<T extends object = Record<string, unknown>> {
  metrics: MetricDef[]
  data: T[]
  xKey?: string
  xFormat?: (v: string) => string
  axes?: ChartAxis[]
  /** Controlled selection, in the order the metrics were switched on. */
  selected?: string[]
  onSelectedChange?: (keys: string[]) => void
  defaultSelected?: string[]
  /** Fewest metrics that stay on (1 keeps the chart from ever going empty). */
  min?: number
  /** Most metrics at once; switching on another drops the oldest. */
  max?: number
  /** Area/bar switch. `false` hides it and draws `defaultType`. */
  chartTypes?: false
  defaultType?: 'area' | 'bar'
  grain?: { value: Grain; onChange: (g: Grain) => void }
  /** Extra controls at the start of the toolbar. */
  toolbar?: React.ReactNode
  /** Under the chart (a key for markers). */
  footer?: React.ReactNode
  columns?: 2 | 3 | 4 | 5 | 6
  statsLoading?: boolean
  loading?: boolean
  height?: ChartHeight
  empty?: string
  /** The sentence under the empty title: what fills this chart. */
  /** Extra lines in the tooltip (markers under the hovered bucket). */
  tooltipExtra?: (x: string, row: T | undefined) => React.ReactNode
  tooltipLabel?: (x: string, row: T | undefined) => React.ReactNode
  /** Reference lines and other overlays, drawn over the series. */
  children?: React.ReactNode
  /** The Card around it. `false` renders bare (the caller supplies the frame). */
  card?: boolean
  className?: string
}

export function MetricChart<T extends object>({
  metrics, data, xKey = 'date', xFormat, axes, selected: selectedProp, onSelectedChange, defaultSelected,
  min = 0, max, chartTypes, defaultType = 'area', grain, toolbar, footer, columns, statsLoading, loading,
  height = 'md', empty = 'No data for this period', tooltipExtra, tooltipLabel, children,
  card = true, className,
}: MetricChartProps<T>) {
  const [own, setOwn] = React.useState<string[]>(defaultSelected ?? (metrics[0] ? [metrics[0].key] : []))
  const selected = (selectedProp ?? own).filter((k) => metrics.some((m) => m.key === k))
  const setSelected = (next: string[]) => {
    if (!selectedProp) setOwn(next)
    onSelectedChange?.(next)
  }
  const [type, setType] = React.useState<'area' | 'bar'>(defaultType)

  const toggle = (key: string) => {
    if (selected.includes(key)) {
      if (selected.length > min) setSelected(selected.filter((k) => k !== key))
      return
    }
    const next = [...selected, key]
    setSelected(max && next.length > max ? next.slice(next.length - max) : next)
  }

  const slotColor = useSeriesColors(selected, metrics.map((m) => m.key))
  const colorOf = (m: MetricDef) => m.color ?? slotColor(m.key)
  const byKey = new Map(metrics.map((m) => [m.key, m]))
  const series: ChartSeries[] = selected.map((k) => {
    const m = byKey.get(k)!
    return { key: k, label: m.label, color: colorOf(m), axis: m.axis, format: m.format, mark: m.mark, stack: m.stack }
  })

  const cols = columns ?? (Math.min(6, Math.max(2, metrics.length)) as 2 | 3 | 4 | 5 | 6)
  const showToolbar = toolbar || chartTypes !== false || grain

  const body = (
    <>
      <StatGroup columns={cols} divided>
        {metrics.map((m) => (
          <Stat
            key={m.key}
            label={m.labelNode ?? m.label}
            leading={
              <>
                <SeriesToggle color={colorOf(m)} checked={selected.includes(m.key)} onCheckedChange={() => toggle(m.key)} />
                {m.leading}
              </>
            }
            onSelect={m.labelNode ? undefined : () => toggle(m.key)}
            info={m.info}
            loading={statsLoading}
            value={m.value}
            delta={m.delta}
          />
        ))}
      </StatGroup>

      {showToolbar && (
        <div className="flex items-center justify-end gap-3 px-card pt-4">
          {toolbar}
          {chartTypes !== false && (
            <ChartTypeToggle value={type} onChange={setType} types={['area', 'bar']} />
          )}
          {grain && (
            <Select value={grain.value} onValueChange={(v) => grain.onChange(v as Grain)}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                {GRAIN_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      )}

      <div className="p-card pt-4">
        <TimeSeriesChart
          type={chartTypes === false ? defaultType : type}
          data={data}
          xKey={xKey}
          xFormat={xFormat}
          series={series}
          axes={axes}
          height={height}
          loading={loading}
          // Rows whose selected series are all zero are also drawn empty (TimeSeriesChart), and that is
          // the caller's "no data" news, not a missing selection.
          empty={series.length === 0 ? 'No metric selected' : empty}
          tooltipExtra={tooltipExtra}
          tooltipLabel={tooltipLabel}
          label={`${series.map((s) => s.label).join(', ')} over time`}
        >
          {children}
        </TimeSeriesChart>
        {footer}
      </div>
    </>
  )

  return card ? <Card className={cn('overflow-hidden', className)}>{body}</Card> : <div className={className}>{body}</div>
}
