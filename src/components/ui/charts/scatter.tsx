'use client'

import * as React from 'react'
import { CartesianGrid, ReferenceArea, Scatter, ScatterChart as RScatterChart, XAxis, YAxis, ZAxis, Cell, LabelList } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipFrame, ChartTooltipRow, CHART_HEIGHT, chartAxisProps, chartGridProps, chartTick, type ChartHeight } from './theme'
import { formatTick, formatValue, niceMax, type Formatter } from './format'
import { emphasisColor } from '@/lib/theme/palette'
import { cn } from '@/lib/utils'

/*
 * Points on two measures: a keyword map (difficulty against volume), a competitive map (keywords
 * against traffic, bubble size = authority). One measure per axis, one colour rule: points are the
 * context grey unless `emphasis` picks them out in blue (the reader's own rows, or a subset that
 * matters), and a point can carry a label.
 *
 *   <ScatterChart points={rows} x={{ key: 'kd', label: 'Difficulty' }} y={{ key: 'volume', log: true }}
 *     emphasis={(p) => p.mine} band={{ x: [0, 40], y: [1000, 'max'], label: 'Quick wins' }} />
 */
export interface ScatterAxis {
  key: string
  label?: string
  format?: Formatter
  /** Log scale, for volumes that span 10 to 100k. */
  log?: boolean
  domain?: [number, number]
}

/** What recharts hands a custom scatter shape. */
interface ScatterPointProps { cx?: number; cy?: number; size?: number; fill?: string; payload?: unknown }

export interface ScatterChartProps<T extends object> {
  points: T[]
  x: ScatterAxis
  y: ScatterAxis
  /** Bubble size: a numeric column, scaled to `sizeRange` px area. */
  size?: { key: string; range?: [number, number] }
  emphasis?: (p: T) => boolean
  /** Text beside a point (only where it returns something). */
  pointLabel?: (p: T) => string | null | undefined
  /** An image inside the bubble (a favicon URL). Drawn when the bubble is big enough to hold it. */
  pointIcon?: (p: T) => string | null | undefined
  /** A shaded region, e.g. the quick-win corner. 'max' runs to the axis end. */
  band?: { x: [number, number | 'max']; y: [number, number | 'max']; label?: string }
  tooltip?: (p: T) => { title: React.ReactNode; rows: { label: React.ReactNode; value: React.ReactNode }[] }
  onPointClick?: (p: T) => void
  height?: ChartHeight
  className?: string
  label?: string
  empty?: string
}

export function ScatterChart<T extends object>({
  points, x, y, size, emphasis, pointLabel, pointIcon, band, tooltip, onPointClick, height = 'md', className, label, empty = 'No data yet',
}: ScatterChartProps<T>) {
  const num = (p: T, key: string) => Number((p as Record<string, unknown>)[key])
  const valid = points.filter((p) => Number.isFinite(num(p, x.key)) && Number.isFinite(num(p, y.key)) && (!y.log || num(p, y.key) > 0) && (!x.log || num(p, x.key) > 0))
  if (!valid.length) {
    return <div className={cn('flex items-center justify-center text-sm text-muted-foreground', CHART_HEIGHT[height], className)}>{empty}</div>
  }
  const max = (key: string) => Math.max(...valid.map((p) => num(p, key)))
  const min = (key: string) => Math.min(...valid.map((p) => num(p, key)))
  const domainOf = (a: ScatterAxis): [number, number] => {
    if (a.domain) return a.domain
    if (a.log) return [Math.pow(10, Math.floor(Math.log10(Math.max(1, min(a.key))))), Math.pow(10, Math.ceil(Math.log10(Math.max(10, max(a.key)))))]
    return [0, niceMax(max(a.key))]
  }
  const xd = domainOf(x), yd = domainOf(y)
  const logTicks = (d: [number, number]) => {
    const out: number[] = []
    for (let v = d[0]; v <= d[1]; v *= 10) out.push(v)
    return out
  }
  const colorOf = (p: T) => emphasisColor(emphasis ? emphasis(p) : true)
  // Emphasised points draw last, so they sit on top of the grey ones.
  const ordered = emphasis ? [...valid].sort((a, b) => Number(emphasis(a)) - Number(emphasis(b))) : valid

  return (
    <ChartContainer label={label} className={cn(CHART_HEIGHT[height], className)}>
      <RScatterChart margin={{ top: 12, right: 24, bottom: x.label ? 18 : 4, left: 4 }}>
        <CartesianGrid {...chartGridProps} />
        {band && (
          <ReferenceArea
            x1={band.x[0]} x2={band.x[1] === 'max' ? xd[1] : band.x[1]}
            y1={band.y[0]} y2={band.y[1] === 'max' ? yd[1] : band.y[1]}
            fill="var(--tone-blue-bg)" fillOpacity={0.7} strokeOpacity={0}
            label={band.label ? { value: band.label, position: 'insideTopLeft', fill: 'var(--tone-blue-fg)', fontSize: 12, fontWeight: 600 } : undefined}
          />
        )}
        <XAxis
          type="number" dataKey={x.key} domain={xd} scale={x.log ? 'log' : 'auto'} ticks={x.log ? logTicks(xd) : undefined}
          tickFormatter={(v) => formatTick(v, x.format ?? 'compact')} tick={chartTick} {...chartAxisProps}
          label={x.label ? { value: x.label, position: 'insideBottom', offset: -12, fill: 'var(--muted-foreground)', fontSize: 12 } : undefined}
        />
        <YAxis
          type="number" dataKey={y.key} domain={yd} scale={y.log ? 'log' : 'auto'} ticks={y.log ? logTicks(yd) : undefined} allowDataOverflow
          tickFormatter={(v) => formatTick(v, y.format ?? 'compact')} tick={chartTick} width={44} {...chartAxisProps}
        />
        {size ? <ZAxis type="number" dataKey={size.key} range={size.range ?? [40, 900]} /> : <ZAxis range={[36, 36]} />}
        <ChartTooltip
          cursor={false}
          content={({ active, payload }) => {
            const p = active && payload?.[0]?.payload as T | undefined
            if (!p) return null
            const t = tooltip?.(p)
            return (
              <ChartTooltipFrame>
                <div className="mb-1 font-medium text-foreground">{t?.title ?? ''}</div>
                <div className="flex flex-col gap-1">
                  {(t?.rows ?? [
                    { label: x.label ?? x.key, value: formatValue((p as Record<string, unknown>)[x.key], x.format ?? 'number') },
                    { label: y.label ?? y.key, value: formatValue((p as Record<string, unknown>)[y.key], y.format ?? 'number') },
                  ]).map((r, i) => <ChartTooltipRow key={i} label={r.label} value={r.value} />)}
                </div>
              </ChartTooltipFrame>
            )
          }}
        />
        <Scatter
          data={ordered}
          isAnimationActive={false}
          shape={pointIcon ? (props: ScatterPointProps) => {
            // The favicon is the mark: sized like the bubble would be, with no circle behind it.
            const r = Math.max(4, Math.sqrt((Number(props.size) || 36) / Math.PI))
            const icon = pointIcon(props.payload as T)
            const s = Math.max(16, Math.min(36, r * 1.4))
            if (!icon) return <circle cx={props.cx} cy={props.cy} r={r} fill={props.fill} />
            return <image href={icon} x={Number(props.cx) - s / 2} y={Number(props.cy) - s / 2} width={s} height={s} preserveAspectRatio="xMidYMid meet" />
          } : undefined}
          onClick={onPointClick ? (d: { payload?: T }) => onPointClick(d?.payload ?? (d as T)) : undefined} cursor={onPointClick ? 'pointer' : undefined}>
          {ordered.map((p, i) => (
            <Cell key={i} fill={colorOf(p)} fillOpacity={emphasis && !emphasis(p) ? 0.75 : 0.9} stroke="var(--background)" strokeWidth={size ? 1.5 : 0.5} />
          ))}
          {pointLabel && (
            <LabelList
              dataKey={(p: T) => pointLabel(p) ?? ''}
              position="right"
              offset={8}
              style={{ fontSize: 12, fill: 'var(--foreground-secondary)' }}
            />
          )}
        </Scatter>
      </RScatterChart>
    </ChartContainer>
  )
}
