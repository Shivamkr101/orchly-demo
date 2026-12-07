'use client'

/**
 * The organic indexing views' metric tiles: each tile's metric can be swapped, and its box
 * toggles the metric's series in the stacked bar chart under them (ui/charts BarChart).
 */
import React from 'react'
import { ChevronDownIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui/button'
import { Delta } from '@/components/ui/delta'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { OTHER_COLOR, SeriesToggle } from '@/components/ui/charts'
import { Stat, StatGroup } from '@/components/ui/stat'
import { InfoTip } from '@/components/ui/info-tip'

/** "Today", "Yesterday", "12 days ago", or a dash. */
export const relDays = (iso: string | null): string => {
  if (!iso) return '–'
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
  return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`
}

export interface TileMetric {
  key: string
  label: string
  color: string
  info: string
  /** Shown beside the option in the picker. */
  count?: number
}

/** Change against the previous reading, as a delta chip. Nothing under 0.1%. */
function TileDelta({ current, previous, lowerIsBetter }: { current: number; previous: number; lowerIsBetter: boolean }) {
  const d = current - previous
  if (d === 0) return null
  const pct = previous ? (d / previous) * 100 : 100
  if (Math.abs(pct) < 0.1) return null
  return (
    <span title="Change vs 7 days ago">
      <Delta value={Math.sign(d) * Math.abs(pct)} decimals={0} suffix="%" lowerIsBetter={lowerIsBetter} />
    </span>
  )
}

/**
 * Up to five tiles over a chart. Each tile's metric can be swapped for any in `options` (picking one
 * already on screen swaps the two), and its box toggles the metric's series in the chart.
 */
export function MetricTiles({
  slots, options, hidden, loading, onToggle, onPick, value, previous, lowerIsBetter,
}: {
  slots: string[]
  options: TileMetric[]
  hidden: Set<string>
  loading: boolean
  onToggle: (key: string) => void
  onPick: (slot: number, key: string) => void
  value: (key: string) => number
  /** The reading ~7 days earlier, or undefined when there is none. */
  previous: (key: string) => number | undefined
  lowerIsBetter: (key: string) => boolean
}) {
  const byKey = new Map(options.map((o) => [o.key, o]))
  const columns = slots.length >= 5 ? 5 : slots.length === 4 ? 4 : 3
  return (
    <StatGroup columns={columns} divided>
      {slots.map((key, slot) => {
        const m = byKey.get(key) ?? { key, label: key, color: OTHER_COLOR, info: '' }
        const prev = previous(key)
        return (
          <Stat
            key={slot}
            leading={<SeriesToggle color={m.color} checked={!hidden.has(key)} onCheckedChange={() => onToggle(key)} />}
            label={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="min-w-0">
                    <span className="truncate">{m.label}</span>
                    <ChevronDownIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-auto">
                  <DropdownMenuRadioGroup value={key} onValueChange={(k) => onPick(slot, k)}>
                    {options.map((o) => (
                      <DropdownMenuRadioItem key={o.key} value={o.key}>
                        <span className="size-2 shrink-0 rounded-sm" style={{ background: o.color }} />
                        <span className="flex-1 truncate">{o.label}</span>
                        {o.count != null && <span className="text-muted-foreground">{o.count}</span>}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            }
            info={m.info ? <InfoTip title={m.label}>{m.info}</InfoTip> : undefined}
            loading={loading}
            value={value(key)}
            delta={prev != null && <TileDelta current={value(key)} previous={prev} lowerIsBetter={lowerIsBetter(key)} />}
          />
        )
      })}
    </StatGroup>
  )
}

/** Picking a metric already in another slot swaps the two, so no metric shows twice. */
export const swapIntoSlot = (cur: string[], slot: number, key: string) => {
  const next = [...cur]
  const existing = next.indexOf(key)
  if (existing !== -1 && existing !== slot) next[existing] = next[slot]
  next[slot] = key
  return next
}
