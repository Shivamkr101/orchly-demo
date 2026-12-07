'use client'

import * as React from 'react'
import { Cell, Pie, PieChart } from 'recharts'
import { ChartContainer, ChartTooltip } from './theme'
import { cn } from '@/lib/utils'

/*
 * A donut: the slices, a hairline of background between them, and an optional figure in the hole.
 * The legend stays with the caller, since what each slice needs beside it (a share, a favicon, a
 * toggle, a blurb) differs by chart. Size the box with className; `size` sets the ring.
 *
 *   <Donut className="h-70" slices={slices} centre={{ value: '1.8k', label: 'Visits' }}
 *     tooltip={<ChartTooltipContent hideLabel />} />
 */
export interface DonutSlice {
  name: string
  value: number
  /** From the palette helpers (seriesColor, sequentialColor, OTHER_COLOR) or a status tone. */
  color: string
}

const RING = {
  sm: { innerRadius: 44, outerRadius: 62, paddingAngle: 1 },
  md: { innerRadius: 55, outerRadius: 95, paddingAngle: 2 },
  lg: { innerRadius: 70, outerRadius: 110, paddingAngle: 2 },
} as const

export function Donut<T extends DonutSlice>({
  slices, size = 'lg', centre, tooltip, label, children, className,
}: {
  /** What the donut shows, for screen readers. */
  label?: string
  slices: T[]
  size?: keyof typeof RING
  /** The figure in the hole and the word under it. */
  centre?: { value: React.ReactNode; label?: React.ReactNode }
  /** Tooltip content (a ChartTooltipContent or a custom one). None: no tooltip. */
  tooltip?: React.ReactElement
  /** Extra recharts children, such as a <Legend>. */
  children?: React.ReactNode
  className?: string
}) {
  const ring = RING[size]
  return (
    <div className={cn('relative', className)}>
      <ChartContainer label={label} className="h-full">
        <PieChart>
          <Pie data={slices} dataKey="value" nameKey="name" cx="50%" cy="50%" {...ring} label={false} labelLine={false} isAnimationActive={false}>
            {slices.map((s, i) => (
              <Cell key={`${s.name}-${i}`} fill={s.color} stroke="var(--background)" strokeWidth={size === 'sm' ? 0 : 2} />
            ))}
          </Pie>
          {tooltip && <ChartTooltip wrapperStyle={{ zIndex: 1000 }} content={tooltip} />}
          {children}
        </PieChart>
      </ChartContainer>
      {centre && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className={cn('tabular-nums text-foreground', size === 'sm' ? 'text-lg' : 'text-3xl')}>{centre.value}</span>
          {centre.label && <span className="mt-0.5 text-xs text-muted-foreground">{centre.label}</span>}
        </div>
      )}
    </div>
  )
}
