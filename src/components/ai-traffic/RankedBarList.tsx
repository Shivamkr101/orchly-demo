'use client'

import React, { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { SegmentedControl } from '@/components/ui/segmented'
import { Button } from '@/components/ui/button'
import { CardFooter, Card, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ChangePill } from './cells'

export interface RankedRow {
  /** Stable identity for the row. */
  key: string
  label: string
  value: number
  /** % change vs the previous period. Omitted or 0 renders no pill. */
  change?: number
  /** Colour a fall as good, for counts that should shrink (errors). */
  lowerIsBetter?: boolean
  /** 16px mark shown before the label: a platform logo, a flag. */
  icon?: React.ReactNode
  /** Wider mark before the label, such as a status-code badge. */
  leading?: React.ReactNode
  /** Extra figures before the change and number, each in its own right-aligned column, such as a share and a URL count. */
  details?: string[]
  /** Explanation shown on hovering the label. */
  tooltip?: React.ReactNode
}

interface RankedBarListProps {
  title: string
  hint?: string
  /** Segmented control at the top left. Omit for a card with a single view. */
  views?: { key: string; label: string }[]
  view?: string
  onViewChange?: (key: string) => void
  /** Grey label above the numbers, saying what they count. */
  valueLabel: string
  rows: RankedRow[]
  /** Rows shown before "Show all". */
  visibleCount?: number
  /** What the list says with no rows. One line, plus the sentence that explains what fills it. */
  empty: { title: string; description?: string }
}

/**
 * A ranked list where each row carries its own bar.
 *
 * Replaces a full table for the "top N by visits" cut. A table spends a column and a header on every
 * number and still leaves you comparing digits; here the bar length is the comparison, so the shape
 * of the list is readable before any number is. Kept for lists that are genuinely one measure per
 * row; anything with several measures to compare per row still belongs in a DataTable.
 */
export function RankedBarList({
  title, hint, views, view, onViewChange, valueLabel, rows, visibleCount = 10, empty,
}: RankedBarListProps) {
  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader
        actions={
          <div className="flex shrink-0 items-center gap-3">
            {views && views.length > 1 ? (
              <SegmentedControl
                size="sm"
                value={view ?? ''}
                onChange={(key) => onViewChange?.(key)}
                options={views.map((v) => ({ value: v.key, label: v.label }))}
              />
            ) : null}
            <span className="text-xs text-muted-foreground">{valueLabel}</span>
          </div>
        }
      >
        <CardTitle info={hint}>{title}</CardTitle>
      </CardHeader>
      <RankedBars rows={rows} visibleCount={visibleCount} empty={empty} />
    </Card>
  )
}

/**
 * The rows of a RankedBarList, for a card that puts something above them (see StatusCodesCard).
 * Rows with no value are dropped; past `visibleCount` a footer button shows the rest.
 */
export function RankedBars({
  rows, visibleCount = 10, empty, rowClassName = 'h-9',
}: { rows: RankedRow[]; visibleCount?: number; empty: { title: string }; /** Row height, for a list that should read larger. */ rowClassName?: string }) {
  const [expanded, setExpanded] = useState(false)

  const sorted = useMemo(() => [...rows].sort((a, b) => b.value - a.value).filter((r) => r.value > 0), [rows])
  // Bars are scaled to the largest row, not to the total: with a long tail every bar would otherwise
  // be a sliver and the list would carry no visual information at all.
  const max = sorted.length > 0 ? sorted[0].value : 0
  const shown = expanded ? sorted : sorted.slice(0, visibleCount)

  return (
    <>
      {shown.length === 0 ? (
        <EmptyState variant="section" art="chart" className="h-100" title={empty.title} />
      ) : (
        <div className="flex flex-col gap-0.5 px-2 pb-2">
          {shown.map((r) => {
            const label = <span className="truncate text-sm text-foreground" title={r.tooltip ? undefined : r.label}>{r.label}</span>
            return (
              <div key={r.key} className={cn('relative flex items-center gap-2 rounded-md px-2', rowClassName)}>
                <div
                  className="absolute inset-y-0 left-0 rounded-md bg-selected"
                  style={{ width: max > 0 ? `${Math.max((r.value / max) * 100, 2)}%` : '0%' }}
                  aria-hidden
                />
                <span className="relative flex min-w-0 flex-1 items-center gap-2">
                  {r.icon ? <span className="flex size-4 shrink-0 items-center justify-center">{r.icon}</span> : null}
                  {r.leading ? <span className="shrink-0">{r.leading}</span> : null}
                  {r.tooltip ? (
                    <Tooltip>
                      <TooltipTrigger asChild><span className="min-w-0 cursor-help truncate">{label}</span></TooltipTrigger>
                      <TooltipContent>{r.tooltip}</TooltipContent>
                    </Tooltip>
                  ) : label}
                </span>
                {r.details ? (
                  // Columns: the figures line up down the list, so they read as a table without its chrome.
                  <span className="relative flex shrink-0 items-center gap-6 text-sm tabular-nums">
                    {r.details.map((d, i) => <span key={i} className="w-20 text-right text-foreground-secondary">{d}</span>)}
                    <span className="w-16 text-right"><ChangePill v={r.change} lowerIsBetter={r.lowerIsBetter} className="text-sm" /></span>
                    <span className="w-16 text-right text-foreground">{r.value.toLocaleString()}</span>
                  </span>
                ) : (
                  <span className="relative flex shrink-0 items-center gap-1.5">
                    <ChangePill v={r.change} lowerIsBetter={r.lowerIsBetter} />
                    <span className="text-sm tabular-nums text-foreground">{r.value.toLocaleString()}</span>
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}

      {sorted.length > visibleCount ? (
        <CardFooter className="mt-auto justify-center">
          <Button variant="ghost" size="sm" onClick={() => setExpanded((e) => !e)}>
            {expanded ? 'Show less' : `Show all ${sorted.length}`}
          </Button>
        </CardFooter>
      ) : null}
    </>
  )
}
