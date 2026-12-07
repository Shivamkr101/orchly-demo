'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { OTHER_COLOR, emphasisColor, sequentialColor } from '@/lib/theme/palette'
import { BarChart, type ChartAxis } from './cartesian'
import { Donut } from './donut'
import { SeriesToggle } from './series-toggle'
import { ChartTooltipContent, faviconAxisTick, shortLabel, type ChartHeight } from './theme'
import { formatValue, type Formatter } from './format'

/*
 * Charts of named things (brands, merchants, topics, platforms), each with its favicon or logo.
 *
 *   EntityBarChart  one measure across entities, ranked: every bar blue, since the favicon and name
 *                   under each one already say which entity it is. Mark an entity `isOwn` and it
 *                   goes blue while the rest recede to the context grey.
 *   ShareChart      one measure split into parts (share of voice, merchant share). The donut is one
 *                   measure cut up, so its slices step down the blue ramp and "Others" is grey; the
 *                   bar view is a ranking, so it follows the EntityBarChart rule.
 */

export interface Entity {
  id: string
  name: string
  value: number
  /** Favicon or logo URL; null draws no mark. */
  icon?: string | null
  /** The subject of the chart (your brand). */
  isOwn?: boolean
  /** The folded tail: drawn grey, never ranked. */
  isOther?: boolean
  /** A fixed colour (a status tone); omitted, the chart assigns one. */
  color?: string
}

/** The donut's slices: parts of one measure, so the blue ramp in rank order, Others grey. */
function shareColors(items: Entity[]): string[] {
  const ranked = items.filter((i) => !i.isOther).length
  let r = 0
  return items.map((i) => i.color ?? (i.isOther ? OTHER_COLOR : sequentialColor(r++, ranked)))
}

/** Vertical bars, a favicon and name under each, the value on top. */
export function EntityBarChart({
  items, format = 'number', yDomain, height = 'md', className, tooltipLabel, label,
}: {
  items: Entity[]
  format?: Formatter
  yDomain?: ChartAxis['domain']
  height?: ChartHeight
  className?: string
  /** The value's name in the tooltip. */
  tooltipLabel?: string
  label?: string
}) {
  const rows = items.map((it) => ({ ...it, tick: shortLabel(it.name) }))
  const hasOwn = items.some((i) => i.isOwn)
  // Blue, or blue for the reader's own row against the context grey. The folded tail is always grey.
  const colorOf = (it: Entity) => (it.isOther ? OTHER_COLOR : emphasisColor(!hasOwn || !!it.isOwn))
  return (
    <BarChart
      data={rows}
      xKey="tick"
      series={[{ key: 'value', label: tooltipLabel ?? 'Value', format }]}
      barColor={(row) => colorOf(row as unknown as Entity)}
      valueLabels
      allTicks
      xHeight={56}
      xTick={faviconAxisTick((t) => {
        const e = rows.find((r) => r.tick === t)
        return e && { favicon: e.icon ?? null, isOwn: e.isOwn }
      }, rows.length)}
      tooltipLabel={(_, row) => row ? `${row.name}${row.isOwn ? ' (You)' : ''}` : ''}
      yDomain={yDomain}
      height={height}
      className={className}
      label={label}
      empty="No data yet"
    />
  )
}

/** Parts of one whole as a donut or ranked bars, with a legend that shows and hides parts. */
export function ShareChart({
  items, view, format = 'percent', ownLabel = 'You', height = 'md', className, centre,
}: {
  items: Entity[]
  view: 'donut' | 'bar'
  format?: Formatter
  ownLabel?: string
  height?: ChartHeight
  className?: string
  centre?: { value: React.ReactNode; label?: React.ReactNode }
}) {
  const colors = shareColors(items)
  const colored = items.map((it, i) => ({ ...it, color: colors[i] }))
  const [hidden, setHidden] = React.useState<Set<string>>(new Set())
  const toggle = (id: string) => setHidden((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  if (view === 'bar') {
    // A ranking of one measure: the entity rule, not the donut's ramp.
    return <EntityBarChart items={items} format={format} height={height} className={className} tooltipLabel="Share" />
  }

  const shown = colored.filter((i) => !hidden.has(i.id))
  return (
    <div className={cn('flex w-full items-center gap-6', className)}>
      <Donut
        className="h-70 w-9/20 shrink-0"
        slices={shown.map((i) => ({ ...i, name: i.name }))}
        centre={centre}
        label="Share by entity"
        tooltip={
          <ChartTooltipContent
            hideLabel
            formatter={(v: number, _n: string, item: { payload: Entity }) => `${formatValue(v, format)}${item.payload.isOwn ? ` (${ownLabel})` : ''}`}
          />
        }
      />
      <div className="grid flex-1 grid-cols-2 content-center gap-x-4 gap-y-1">
        {colored.map((item) => (
          <label key={item.id} className="flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 transition-colors hover:bg-hover">
            <SeriesToggle color={item.color} checked={!hidden.has(item.id)} onCheckedChange={() => toggle(item.id)} />
            {item.icon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.icon} alt="" className="size-4 shrink-0 rounded-sm" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }} />
            )}
            <span className="min-w-0 flex-1 truncate text-sm text-foreground-secondary" title={item.name}>
              {item.isOther ? item.name : formatValue(item.value, format)}
            </span>
            {item.isOther && <span className="text-sm tabular-nums text-foreground-secondary">{formatValue(item.value, format)}</span>}
            {item.isOwn && <Badge tone="blue" size="sm">{ownLabel}</Badge>}
          </label>
        ))}
      </div>
    </div>
  )
}
