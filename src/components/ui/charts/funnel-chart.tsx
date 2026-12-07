'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { sequentialColor } from '@/lib/theme/palette'

/*
 * A funnel: how many of a population get through each stage, in order.
 *
 * Drawn as a funnel lying on its side, one slice per stage, narrowing left to right. The height at
 * each step is a gentle fixed taper (so it always reads as a funnel) times the share of the start
 * still standing, so a real drop cuts into the shape and a stage that loses nothing does not
 * pretend to. The labels carry the exact numbers: the count, its share of the start, and what that
 * stage lost, in red.
 *
 * Colour steps down the blue ramp (sequentialColor) one stage at a time; a stage that was not
 * measured is grey and says so.
 *
 *   <FunnelChart stages={[{ label: 'Crawled', value: 1200 }, { label: 'Indexable', value: 940 }]} />
 */
export interface FunnelStage {
  label: string
  value: number
  /** One line on what the stage checks, shown on hover. */
  hint?: string
  /** Not measured on this run: drawn grey and labelled, never read as a result. */
  muted?: boolean
}

/** The fixed taper: the neck's height as a share of the mouth's, before the data narrows it. */
const NECK = 0.62

export function FunnelChart({
  stages,
  unit = 'pages',
  className,
}: {
  stages: FunnelStage[]
  /** What is being counted, for the hover text. */
  unit?: string
  className?: string
}) {
  const n = stages.length
  const total = stages[0]?.value ?? 0
  /*
   * Half-height of the silhouette at the right edge of stage k, in a 0..100 box: the fixed taper
   * times the share still standing. An unmeasured stage holds the height before it rather than
   * narrowing, since nothing was measured to narrow it. Boundary -1 is the mouth.
   */
  const heights: number[] = []
  stages.forEach((s, k) => {
    const taper = 1 - (1 - NECK) * ((k + 1) / Math.max(1, n))
    const ratio = total ? s.value / total : 1
    heights.push(s.muted && k > 0 ? heights[k - 1] : 50 * taper * ratio)
  })
  const half = (k: number) => (k === 0 ? 50 : heights[k - 1])
  const x = (k: number) => (k / Math.max(1, n)) * 100

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {/* Numbers over each slice. */}
      <div className="grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => {
          const share = total ? Math.round((s.value / total) * 100) : 0
          const lost = i === 0 ? 0 : Math.max(0, stages[i - 1].value - s.value)
          return (
            <div key={s.label} className="flex min-w-0 flex-col px-2">
              {s.muted ? (
                <>
                  <span className="text-lg text-muted-foreground">&ndash;</span>
                  <span className="text-xs text-muted-foreground">Not measured</span>
                </>
              ) : (
                <>
                  <span className="text-lg tabular-nums text-foreground">{s.value.toLocaleString()}</span>
                  <span className="flex items-center gap-1.5 text-xs tabular-nums">
                    <span className="text-foreground-secondary">{share}%</span>
                    {lost > 0 && <span className="tone-red font-medium text-tone-fg">-{lost.toLocaleString()} lost</span>}
                  </span>
                </>
              )}
            </div>
          )
        })}
      </div>

      {/* The silhouette: one trapezoid per stage, stretched to the card, a hairline gap between.
          A column of hover targets sits over it, one per slice, carrying the shared tooltip. */}
      <div className="relative">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-28 w-full" aria-hidden>
        {stages.map((s, i) => {
          const x0 = x(i) + (i === 0 ? 0 : 0.15)
          const x1 = x(i + 1) - (i === n - 1 ? 0 : 0.15)
          const points = [
            `${x0},${50 - half(i)}`, `${x1},${50 - half(i + 1)}`,
            `${x1},${50 + half(i + 1)}`, `${x0},${50 + half(i)}`,
          ].join(' ')
          // Each stage a step down the blue ramp: one measure, narrowing.
          return (
            <polygon
              key={s.label}
              points={points}
              fill={s.muted ? 'var(--chart-grid)' : sequentialColor(i, n + 1)}
            />
          )
        })}
      </svg>
      <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => {
          const share = total ? Math.round((s.value / total) * 100) : 0
          const lost = i === 0 ? 0 : Math.max(0, stages[i - 1].value - s.value)
          return (
            <Tooltip key={s.label}>
              <TooltipTrigger asChild>
                <div className="h-full rounded-md transition-colors hover:bg-foreground/5" aria-label={s.label} />
              </TooltipTrigger>
              <TooltipContent side="top">
                <p className="font-medium">{s.label}</p>
                {s.hint && <p className="text-inverse-foreground/70">{s.hint}</p>}
                <p className="mt-1 tabular-nums">
                  {s.muted
                    ? 'Not measured on this crawl.'
                    : `${s.value.toLocaleString()} ${unit} through (${share}%)${lost > 0 ? `, ${lost.toLocaleString()} lost here` : ''}`}
                </p>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      </div>

      {/* Stage names under their slices. */}
      <div className="grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stages.map((s) => (
          <span key={s.label} className="truncate px-2 text-xs text-foreground-secondary" title={s.hint}>
            {s.label}
          </span>
        ))}
      </div>
    </div>
  )
}
