'use client'

import * as React from 'react'
import {
  Area, Bar, Cell, ComposedChart, CartesianGrid, LabelList, Line, XAxis, YAxis,
} from 'recharts'

import { cn } from '@/lib/utils'
import { ChartBarIcon } from '@heroicons/react/24/outline'

import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { emphasisColor, seriesColor } from '@/lib/theme/palette'
import {
  CHART_HEIGHT, CHART_MARKS, ChartContainer, ChartLegend, ChartTooltip, ChartTooltipFrame, ChartTooltipRow,
  chartAxisProps, chartBarCursor, chartBarLabel, chartGridProps, chartLineCursor, type AxisTickProps, type ChartHeight,
} from './theme'
import { formatTick, formatValue, type Formatter } from './format'

/*
 * The cartesian charts: AreaChart, LineChart and BarChart share one engine, so a time series
 * switched from area to bar keeps its axes, colours, tooltip and spacing.
 *
 *   <AreaChart data={rows} series={[{ key: 'clicks', label: 'Clicks' }]} yFormat="compact" />
 *   <BarChart data={rows} xKey="name" series={[...]} horizontal valueLabels />
 *   <BarChart data={rows} series={parts} stacked />
 *
 * Colour: a series without `color` takes its slot colour (first series blue). Pass a colour only for
 * a fixed meaning (a metric token, a status tone, a step of the blue ramp for parts of one measure).
 *
 * Two structural cases, and the structure of the chart decides which, never what the data means:
 *
 *   SERIES      several series in one chart (lines, areas, grouped or stacked bars with a key): each
 *               takes its identity's slot colour, the first one blue
 *   CATEGORIES  one measure along a category axis (a ranking of brands, domains, pages, keywords):
 *               every bar is blue, because the category's own name already identifies it and a
 *               second colour encoding adds nothing. The one variation is `emphasis`: the reader's
 *               own row goes blue and the rest go the context grey
 *
 * The exception is a bar whose colour IS the reading (sentiment polarity, an indexing state): that
 * passes a status tone through `barColor`. Parts of one measure (a stacked breakdown of one metric,
 * ordinal buckets, a donut of shares) take sequentialColor's blue ramp instead of either case.
 *
 * Axes: one y axis unless series name others through `axis`; the first axis in use sits left, a
 * second right, any further ones are hidden (their series still scale on their own).
 */

type Kind = 'area' | 'line' | 'bar'

export interface ChartSeries {
  key: string
  label: string
  /** A token or palette helper value. Omitted: the series' slot colour. */
  color?: string
  /** The y axis this series is measured on (an `axes` id). */
  axis?: string
  /** How its values print in the tooltip and value labels. */
  format?: Formatter
  /** Drawn dashed: a comparison or a projection beside the real line. */
  dashed?: boolean
  /** Shown before the name in the tooltip (a favicon). */
  icon?: React.ReactNode
  /**
   * This series' own mark, overriding the chart's kind: parts of a total as stacked bars under a
   * score drawn as an area, in one chart. Omitted: the chart's kind.
   */
  mark?: Kind
  /** Series sharing a stack id stack on each other. Omitted: the chart's `stacked` setting. */
  stack?: string
}

export interface ChartAxis {
  id: string
  format?: Formatter
  /** Lower is better (a rank): 1 at the top. */
  reversed?: boolean
  domain?: [number | string | ((v: number) => number), number | string | ((v: number) => number)]
  /** A short unit label along the axis. */
  label?: string
  allowDecimals?: boolean
  width?: number
}

/** Read one field of a chart row; series and xKey name fields the row type does not declare. */
const fieldOf = (row: object | undefined, key: string): unknown => (row as Record<string, unknown> | undefined)?.[key]

/**
 * A row of a chart: any object, its fields named by `xKey` and the series keys. The x value reaches
 * the formatters and tooltips as a string: every chart here plots dates or names along x.
 */
export interface CartesianChartProps<T extends object = Record<string, unknown>> {
  data: T[]
  /** The category or date column. */
  xKey?: string
  series: ChartSeries[]
  /** Several y axes; omit for one, described by the y* shorthands. */
  axes?: ChartAxis[]
  yFormat?: Formatter
  yDomain?: ChartAxis['domain']
  yLabel?: string
  reversed?: boolean
  allowDecimals?: boolean
  /** The x tick text. */
  xFormat?: (value: string) => string
  /** A custom x tick (faviconAxisTick) and the height it needs. */
  xTick?: boolean | ((props: AxisTickProps) => React.ReactNode)
  xHeight?: number
  /** Every category gets a tick (bar charts of named things). */
  allTicks?: boolean
  /** Tooltip heading; default the x value through xFormat. */
  tooltipLabel?: (x: string, row: T | undefined) => React.ReactNode
  /** Extra lines under the tooltip rows. */
  tooltipExtra?: (x: string, row: T | undefined) => React.ReactNode
  /** A tooltip value other than the plotted one (the raw figure behind a normalised bar). */
  tooltipValue?: (seriesKey: string, row: T) => React.ReactNode
  /** Order tooltip rows by value. */
  tooltipSort?: 'asc' | 'desc'
  hideTooltip?: boolean
  /** A key under the plot. On by default when there are 2+ series and no picker elsewhere says which is which. */
  legend?: boolean
  stacked?: boolean
  height?: ChartHeight
  /** An exact plot height in px, for charts that grow with their rows (horizontal bars). */
  plotHeight?: number
  className?: string
  loading?: boolean
  /** Shown instead of the plot when there is nothing to draw. */
  empty?: string
  /** What the chart shows, for screen readers. */
  label?: string
  /** More recharts elements, drawn over the series (ReferenceLine). */
  children?: React.ReactNode
  margin?: { top?: number; right?: number; bottom?: number; left?: number }
}

export interface BarChartProps<T extends object = Record<string, unknown>> extends CartesianChartProps<T> {
  /** Bars run left to right, categories down the side: for long names or many categories. */
  horizontal?: boolean
  /** Print each bar's value at its end: `true` for a single series, or name the one series to label
   *  (and how) when bars are grouped. */
  valueLabels?: boolean | { series: string; format?: (row: T) => string }
  /**
   * The reader's own row among the categories (their brand). It goes blue and every other bar goes
   * the context grey; with no match every bar stays blue. Nothing else varies a bar's colour.
   */
  emphasis?: (row: T, index: number) => boolean
  /** A bar whose colour is the reading: a status tone, a sentiment polarity. The one exception. */
  /**
   * A bar's colour from its ROW, not its series: a status tone, or a category that carries its own
   * brand colour (an AI platform). `seriesKey` is given so a grouped chart can vary by both, e.g.
   * this period in the platform's colour and the previous one a lighter step of it.
   */
  barColor?: (row: T, index: number, seriesKey: string) => string
  barSize?: number
  /** Width of the category column in a horizontal chart. */
  categoryWidth?: number
}


/** Recharts reads an explicit `undefined` as a value, not as "use the default"; pass only what is set. */
const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

function useGradientId() {
  return 'g' + React.useId().replace(/[^a-zA-Z0-9]/g, '')
}

function CartesianChart<T extends object>({
  kind, data, xKey = 'date', series, axes, yFormat, yDomain, yLabel, reversed, allowDecimals,
  xFormat, xTick, xHeight, allTicks, tooltipLabel, tooltipExtra, tooltipValue, tooltipSort, hideTooltip, legend,
  stacked, height = 'md', plotHeight, className, loading, empty = 'No data for this period', label,
  children, margin, horizontal, valueLabels, emphasis, barColor, barSize, categoryWidth,
}: BarChartProps<T> & { kind: Kind }) {
  const gid = useGradientId()
  const box = cn(!plotHeight && CHART_HEIGHT[height], className)
  const boxStyle = plotHeight ? { height: plotHeight } : undefined

  if (loading) return <Skeleton className={cn('w-full', box)} style={boxStyle} />
  /*
   * A plot of nothing but zeroes is a plot of no data, and it has to say so.
   *
   * Every one of these series is a count or a share of something that happened: visits, mentions,
   * a rate. When the rows exist but every value in them is zero, the source ran and found nothing,
   * which is the same news as no rows at all. Drawn instead of said, it becomes a chart with a
   * flat line pinned to the axis, which reads as a real and rather alarming measurement.
   */
  const blank = data.length > 0 && series.every((sr) => data.every((row) => !fieldOf(row, sr.key)))
  if (!data.length || !series.length || blank) {
    /* The chart mark on the grid, so an empty plot reads as a designed state rather than a
       chart that failed to draw. Tall enough boxes only; a 160px plot has no room for it. */
    return (
      <EmptyState
        variant="section"
        icon={height === 'xs' ? undefined : ChartBarIcon}
        title={empty}
        className={cn('py-0', box)}
      />
    )
  }

  const colored = series.map((s, i) => ({ ...s, color: s.color ?? seriesColor(i) }))
  const byKey = new Map(colored.map((s) => [s.key, s]))

  // Axes in use, in the order their series appear.
  const axisDefs: ChartAxis[] = axes?.length
    ? axes
    : [{ id: 'y', format: yFormat ?? series[0]?.format, reversed, domain: yDomain, label: yLabel, allowDecimals }]
  const axisOf = (s: ChartSeries) => s.axis ?? axisDefs[0].id
  const used = axisDefs.filter((a) => colored.some((s) => axisOf(s) === a.id))
  const formatOf = (s: ChartSeries) => s.format ?? axisDefs.find((a) => a.id === axisOf(s))?.format ?? yFormat

  const showLegend = legend ?? false
  const single = colored.length === 1
  /*
   * One measure along a category axis: every bar blue, unless one of them is the reader's own and
   * the rest can recede. A highlight that matches nothing greys nothing: a chart where every bar is
   * de-emphasised says something false.
   */
  const emphasised = kind === 'bar' && single && emphasis && data.some((row, i) => emphasis(row, i))
  const barFill = barColor
    ?? (emphasised ? (row: T, i: number) => emphasisColor(emphasis!(row, i)) : undefined)
  const labelled = valueLabels === true ? (single ? colored[0].key : null) : valueLabels ? valueLabels.series : null
  const labelRowFormat = typeof valueLabels === 'object' ? valueLabels.format : undefined

  const rowAt = (x: unknown) => data.find((r) => fieldOf(r, xKey) === x)

  const tooltip = !hideTooltip && (
    <ChartTooltip
      cursor={kind === 'bar' ? chartBarCursor : chartLineCursor}
      wrapperStyle={{ zIndex: 50 }}
      content={({ active, payload, label }) => {
        if (!active || !payload?.length) return null
        const x = String(label ?? '')
        const row: T | undefined = (payload[0]?.payload as T | undefined) ?? rowAt(label)
        let items = payload.filter((p) => p.value !== null && p.value !== undefined)
        if (tooltipSort) items = [...items].sort((a, b) => (tooltipSort === 'asc' ? Number(a.value) - Number(b.value) : Number(b.value) - Number(a.value)))
        const heading = tooltipLabel ? tooltipLabel(x, row) : xFormat ? xFormat(x) : label
        return (
          <ChartTooltipFrame>
            {heading != null && heading !== '' && <div className="mb-1.5 font-ui text-foreground">{heading}</div>}
            <div className="grid gap-1.5">
              {items.map((p, i) => {
                const s = byKey.get(String(p.dataKey))
                const color = barFill && row ? barFill(row, data.indexOf(row), String(p.dataKey)) : s?.color ?? p.color
                return (
                  <ChartTooltipRow
                    key={`${p.dataKey}-${i}`}
                    color={color}
                    icon={s?.icon}
                    dashed={s?.dashed}
                    label={s?.label ?? p.name}
                    value={tooltipValue && row ? tooltipValue(String(p.dataKey), row) : formatValue(p.value, s ? formatOf(s) : yFormat)}
                  />
                )
              })}
            </div>
            {tooltipExtra?.(x, row)}
          </ChartTooltipFrame>
        )
      }}
    />
  )

  const categoryAxis = horizontal ? (
    <YAxis
      key="cat"
      type="category"
      dataKey={xKey}
      {...chartAxisProps}
      width={categoryWidth ?? 120}
      interval={0}
      {...defined({ tickFormatter: xFormat, tick: xTick })}
    />
  ) : (
    <XAxis
      key="cat"
      dataKey={xKey}
      {...chartAxisProps}
      interval={allTicks ? 0 : 'preserveStartEnd'}
      {...defined({ tickFormatter: xTick ? undefined : xFormat, tick: xTick, height: xHeight, minTickGap: allTicks ? undefined : 24 })}
    />
  )

  const valueAxes = used.map((a, i) => {
    const common = defined({
      ...chartAxisProps,
      reversed: a.reversed,
      domain: a.domain ?? (a.reversed ? [1, 'auto'] : [0, 'auto']),
      allowDecimals: a.allowDecimals,
      tickFormatter: (v: number) => formatTick(v, a.format),
    })
    if (horizontal) {
      return <XAxis key={a.id} {...common} type="number" xAxisId={a.id} hide={!!labelled && single} />
    }
    return (
      <YAxis
        key={a.id}
        {...common}
        yAxisId={a.id}
        orientation={i === 1 ? 'right' : 'left'}
        hide={i >= 2}
        width={a.width ?? 44}
        {...defined({ label: a.label ? { value: a.label, angle: -90, position: i === 1 ? 'insideRight' : 'insideLeft', style: { textAnchor: 'middle' } } : undefined })}
      />
    )
  })

  const axisProp = (s: ChartSeries) => (horizontal ? { xAxisId: axisOf(s) } : { yAxisId: axisOf(s) })
  const stackId = stacked ? 'stack' : undefined

  const markOf = (s: ChartSeries): Kind => s.mark ?? kind
  const stackOf = (s: ChartSeries) => s.stack ?? stackId
  const marks = colored.map((s, i) => {
    const sk = stackOf(s)
    if (markOf(s) === 'bar') {
      // Only the last bar of a stack gets the rounded top.
      const top = !sk || !colored.slice(i + 1).some((o) => markOf(o) === 'bar' && stackOf(o) === sk)
      const r = CHART_MARKS.barRadius
      return (
        <Bar
          key={s.key}
          dataKey={s.key}
          name={s.label}
          fill={s.color}
          {...axisProp(s)}
          maxBarSize={CHART_MARKS.maxBarSize}
          isAnimationActive={false}
          {...defined({ stackId: sk, barSize, radius: top ? (horizontal ? [0, r, r, 0] : [r, r, 0, 0]) : undefined })}
        >
          {barFill && data.map((row, ri) => <Cell key={ri} fill={barFill(row, ri, s.key)} />)}
          {labelled === s.key && (
            labelRowFormat ? (
              <LabelList
                dataKey={s.key}
                content={({ x, y, width, height: h, index }) => (
                  <text
                    x={horizontal ? Number(x) + Number(width) + 6 : Number(x) + Number(width) / 2}
                    y={horizontal ? Number(y) + Number(h) / 2 : Number(y) - 8}
                    textAnchor={horizontal ? 'start' : 'middle'}
                    dominantBaseline="middle"
                    style={chartBarLabel}
                  >
                    {index !== undefined && labelRowFormat(data[index])}
                  </text>
                )}
              />
            ) : (
              <LabelList
                dataKey={s.key}
                position={horizontal ? 'right' : 'top'}
                offset={6}
                formatter={(v) => formatValue(v, formatOf(s))}
                style={chartBarLabel}
              />
            )
          )}
        </Bar>
      )
    }
    if (markOf(s) === 'line') {
      return (
        <Line
          key={s.key}
          type="linear"
          dataKey={s.key}
          name={s.label}
          stroke={s.color}
          strokeWidth={CHART_MARKS.strokeWidth}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--background)' }}
          connectNulls
          isAnimationActive={false}
          {...axisProp(s)}
          {...defined({ strokeDasharray: s.dashed ? '5 4' : undefined })}
        />
      )
    }
    const axis = used.find((a) => a.id === axisOf(s))
    return (
      <Area
        key={s.key}
        type="linear"
        dataKey={s.key}
        name={s.label}
        stroke={s.color}
        strokeWidth={CHART_MARKS.strokeWidth}
        fill={sk ? s.color : `url(#${gid}-${i})`}
        fillOpacity={sk ? 0.5 : 1}
        {...defined({ stackId: sk, strokeDasharray: s.dashed ? '5 4' : undefined })}
        dot={false}
        activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--background)' }}
        connectNulls
        isAnimationActive={false}
        {...(axis?.reversed ? { baseValue: 'dataMax' as const } : {})}
        {...axisProp(s)}
      />
    )
  })

  return (
    <div className={cn('flex w-full min-w-0 flex-col', box)} style={boxStyle}>
      <ChartContainer label={label} className="min-h-0 flex-1">
        <ComposedChart
          data={data}
          layout={horizontal ? 'vertical' : 'horizontal'}
          margin={{ top: labelled && !horizontal ? 24 : 8, right: horizontal && labelled ? 48 : 8, bottom: 0, left: 0, ...margin }}
          barGap={CHART_MARKS.barGap}
          barCategoryGap="24%"
        >
          {colored.some((s) => markOf(s) === 'area' && !stackOf(s)) && (
            <defs>
              {colored.map((s, i) => (
                <linearGradient key={s.key} id={`${gid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity={0.16} />
                  <stop offset="100%" stopColor={s.color} stopOpacity={0.01} />
                </linearGradient>
              ))}
            </defs>
          )}
          <CartesianGrid {...chartGridProps} vertical={horizontal ? !(labelled && single) : false} horizontal={!horizontal} />
          {categoryAxis}
          {valueAxes}
          {tooltip}
          {marks}
          {children}
        </ComposedChart>
      </ChartContainer>
      {showLegend && colored.length > 1 && (
        <ChartLegend className="mt-3 justify-center" items={colored.map((s) => ({ key: s.key, label: s.label, color: s.color, dashed: s.dashed }))} />
      )}
    </div>
  )
}

/** A time series as filled areas: one measure's volume over time, or a few side by side. */
export function AreaChart<T extends object>(props: CartesianChartProps<T>) {
  return <CartesianChart kind="area" {...props} />
}

/** A time series as lines: several series compared, or ranks where a fill would mislead. */
export function LineChart<T extends object>(props: CartesianChartProps<T>) {
  return <CartesianChart kind="line" {...props} />
}

/** Bars: grouped by default, `stacked` for parts of a total, `horizontal` for long category names. */
export function BarChart<T extends object>(props: BarChartProps<T>) {
  return <CartesianChart kind="bar" {...props} />
}

/** Area, line or bar picked at run time (a chart-type toggle). */
export function TimeSeriesChart<T extends object>({ type, ...props }: BarChartProps<T> & { type: Kind }) {
  return <CartesianChart kind={type} {...props} />
}

/**
 * A trend in a table cell: no axes, no tooltip, no grid. `reversed` for a rank, so up is better.
 */
export function Sparkline({
  data, dataKey, color = 'var(--chart-1)', reversed, className,
}: {
  data: object[]
  dataKey: string
  color?: string
  reversed?: boolean
  className?: string
}) {
  const gid = useGradientId()
  return (
    // pointer-events-none: Recharts sets its own cursor, which would beat a clickable cell's.
    <div className={cn('pointer-events-none h-10 w-20', className)} aria-hidden>
      <ChartContainer className="h-full">
        <ComposedChart data={data} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.24} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide reversed={!!reversed} domain={['dataMin', 'dataMax']} />
          <Area
            type="linear"
            dataKey={dataKey}
            stroke={color}
            fill={`url(#${gid})`}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
            {...(reversed ? { baseValue: 'dataMax' as const } : {})}
          />
        </ComposedChart>
      </ChartContainer>
    </div>
  )
}

/** A marker line over a cartesian chart (an event date, a target), passed as a child. */
export { ReferenceLine } from 'recharts'
