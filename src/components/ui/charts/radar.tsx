'use client'

import * as React from 'react'
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar as RechartsRadar, RadarChart as RechartsRadarChart } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipFrame, ChartTooltipRow, shortLabel } from './theme'
import { cn } from '@/lib/utils'

/*
 * A radar: one axis per category, one filled shape per series, all on the same 0..max scale. For
 * comparing a few entities across the same handful of qualities ("brand shape"). More than three
 * series or ten axes stops being readable, so the caller picks which to draw; the legend stays with
 * the caller, like Donut.
 *
 *   <RadarChart className="h-80" axes={['Ease of setup', 'Pricing']} max={100}
 *     series={[{ key: 'own', label: 'SourceLoop', color: seriesColor(0), values: [72, 40] }]} />
 */
export interface RadarSeries {
  key: string
  label: string
  /** From the palette helpers (seriesColor, emphasisColor). */
  color: string
  /** One value per axis, in axis order. */
  values: number[]
}

export function RadarChart({
  axes, series, max = 100, format = (v: number) => String(Math.round(v)), label, className,
}: {
  axes: string[]
  series: RadarSeries[]
  max?: number
  format?: (v: number) => string
  /** What the chart shows, for screen readers. */
  label?: string
  className?: string
}) {
  const data = axes.map((axis, i) => ({
    axis,
    ...Object.fromEntries(series.map((s) => [s.key, s.values[i] ?? 0])),
  }))
  return (
    <div className={cn('relative', className)}>
      <ChartContainer label={label} className="h-full">
        <RechartsRadarChart data={data} outerRadius="72%" margin={{ top: 8, right: 24, bottom: 8, left: 24 }}>
          <PolarGrid stroke="var(--chart-grid)" />
          <PolarAngleAxis
            dataKey="axis"
            tick={{ fontSize: 12, fill: 'var(--foreground-secondary)' }}
            tickFormatter={(v: string) => shortLabel(v, 18)}
          />
          <PolarRadiusAxis domain={[0, max]} tick={false} axisLine={false} tickCount={5} />
          {series.map((s, i) => (
            <RechartsRadar
              key={s.key}
              name={s.label}
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={1.5}
              fill={s.color}
              fillOpacity={i === 0 ? 0.28 : 0.16}
              dot={{ r: 3, fill: 'var(--background)', stroke: s.color, strokeWidth: 1.5 }}
              isAnimationActive={false}
            />
          ))}
          <ChartTooltip
            wrapperStyle={{ zIndex: 1000 }}
            content={({ active, payload, label: axis }) => (active && payload?.length ? (
              <ChartTooltipFrame>
                <p className="mb-1 font-medium text-foreground">{axis}</p>
                {payload.map((p) => (
                  <ChartTooltipRow key={String(p.dataKey)} color={(p as { stroke?: string }).stroke} label={p.name} value={format(Number(p.value))} />
                ))}
              </ChartTooltipFrame>
            ) : null)}
          />
        </RechartsRadarChart>
      </ChartContainer>
    </div>
  )
}
