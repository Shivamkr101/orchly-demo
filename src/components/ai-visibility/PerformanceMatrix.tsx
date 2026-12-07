'use client'
import { ChevronUpIcon, ChevronDownIcon } from '@heroicons/react/16/solid'
import { TableCellsIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Delta } from '@/components/ui/delta'
import { EmptyState } from '@/components/ui/empty-state'
import { InfoTip } from '@/components/ui/info-tip'
import { Pager } from '@/components/ui/pager'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { getBrandFavicon } from '@/lib/favicon'
import { cn } from '@/lib/utils'
import type { BrandRankings, RankingBrand, RankingCell, RankingRow } from '@/lib/ai-visibility/brand-rankings'
import {
  DIMENSION_LABEL, METRICS, MIN_VISIBILITY, GroupLabel, RankingControls, metricValue, useRankingsCard,
  type RankingFilters, type RankingMetric,
} from './brand-rankings-card'
import { Refreshing } from './refreshing'

/*
 * Performance Matrix: every tracked brand against every topic, platform or prompt, each cell shaded
 * on the selected metric. Reads the same brand-rankings payload as Top Visible Brands.
 *
 * Platforms are few, so that view puts brands down the side and platforms across. Topics and prompts
 * can run to dozens, so those go down the side (paged) with brands across.
 *
 * Shading is on the real value, not relative to the row, so a colour means the same number anywhere in
 * the table: 3% stays red even when every rival sits at 1%.
 */

const PAGE_SIZE = 15

// Good to bad, five steps. Position is absolute (1st is 1st anywhere); sentiment uses the app's 0-100 bands.
const RAMP: BadgeTone[] = ['green', 'lime', 'yellow', 'orange', 'red']

const BANDS: Record<RankingMetric, { min: number; label: string; meaning: string }[]> = {
  visibility: [
    { min: 60, label: '60% and above', meaning: 'Mentioned in most answers' },
    { min: 35, label: '35 to 59%', meaning: 'Mentioned in about half' },
    { min: 15, label: '15 to 34%', meaning: 'Turns up regularly' },
    { min: 5, label: '5 to 14%', meaning: 'Occasional' },
    { min: 0, label: 'Under 5%', meaning: 'Rarely mentioned' },
  ],
  // Share of voice splits one answer between every brand in it, so its bands sit lower than visibility's.
  shareOfVoice: [
    { min: 30, label: '30% and above', meaning: 'Dominates the conversation' },
    { min: 20, label: '20 to 29%', meaning: 'A leading voice' },
    { min: 10, label: '10 to 19%', meaning: 'A regular voice' },
    { min: 5, label: '5 to 9%', meaning: 'Occasional' },
    { min: 0, label: 'Under 5%', meaning: 'Rarely heard' },
  ],
  // Position bands are upper bounds: a smaller position is better.
  position: [
    { min: 1.5, label: '1st', meaning: 'Named first' },
    { min: 2.5, label: '2nd', meaning: 'Named second' },
    { min: 3.5, label: '3rd', meaning: 'Named third' },
    { min: 5.5, label: '4th to 5th', meaning: 'Well down the answer' },
    { min: Infinity, label: '6th or lower', meaning: 'Few readers get this far' },
  ],
  sentiment: [
    { min: 67, label: '67 and above', meaning: 'Positive' },
    { min: 56, label: '56 to 66', meaning: 'Leaning positive' },
    { min: 45, label: '45 to 55', meaning: 'Neutral' },
    { min: 34, label: '34 to 44', meaning: 'Leaning negative' },
    { min: 0, label: 'Under 34', meaning: 'Negative' },
  ],
}

function tone(metric: RankingMetric, v: number): BadgeTone {
  const bands = BANDS[metric]
  const i = metric === 'position' ? bands.findIndex((b) => v < b.min) : bands.findIndex((b) => v >= b.min)
  return RAMP[i < 0 ? RAMP.length - 1 : i]
}

function Legend({ metric }: { metric: RankingMetric }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex cursor-help items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{metric === 'position' ? '6th+' : 'Low'}</span>
          <div className="flex overflow-hidden rounded-sm inset-ring inset-ring-border">
            {[...RAMP].reverse().map((t) => <span key={t} className={cn(`tone-${t}`, 'h-3.5 w-5 bg-tone')} />)}
          </div>
          <span className="text-xs text-muted-foreground">{metric === 'position' ? '1st' : 'High'}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="mb-1.5 font-medium">{METRICS[metric].label} colours</div>
        <div className="space-y-1">
          {BANDS[metric].map((b, i) => (
            <div key={b.label} className="flex items-center gap-2">
              <span className={cn(`tone-${RAMP[i]}`, 'size-3 shrink-0 rounded-sm bg-tone')} />
              <span className="font-medium">{b.label}</span>
              <span className="ml-auto pl-3 text-right text-inverse-foreground/70">{b.meaning}</span>
            </div>
          ))}
        </div>
        <div className="mt-1.5 border-t border-border-inverse pt-1.5 text-inverse-foreground/70">
          Grey means not mentioned{metric === 'visibility' ? '' : `, or in under ${MIN_VISIBILITY}% of answers`}.
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

function BrandLabel({ b }: { b: RankingBrand }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={getBrandFavicon(b.name, b.domain || undefined)}
        alt=""
        width={18}
        height={18}
        className="shrink-0 rounded-sm"
        onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }}
      />
      <span className={cn('truncate', b.isOwn && 'font-medium text-interactive')} title={b.name}>{b.name}</span>
      {b.isOwn && <Badge tone="blue" size="sm">You</Badge>}
    </span>
  )
}

function ValueCell({ metric, cell, title }: { metric: RankingMetric; cell?: RankingCell; title: string }) {
  const v = metricValue(metric, cell)
  const t = v == null ? null : tone(metric, v)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            'flex h-10 items-center justify-center rounded-md text-sm font-medium tabular-nums transition-shadow hover:ring-2 hover:ring-foreground hover:ring-offset-1',
            t ? `tone-${t} bg-tone text-tone-fg` : 'bg-muted text-muted-foreground',
          )}
        >
          {v == null ? '-' : METRICS[metric].format(v)}
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="mb-1 font-medium">{title}</div>
        {cell ? (
          <div className="space-y-0.5">
            {(Object.keys(METRICS) as RankingMetric[]).map((k) => {
              const mv = metricValue(k, cell)
              return (
                <div key={k} className="flex items-center gap-2">
                  <span className="text-inverse-foreground/70">{METRICS[k].label}</span>
                  <span className="ml-auto tabular-nums">{mv == null ? '-' : METRICS[k].format(mv)}</span>
                  {mv != null && <Delta value={METRICS[k].change(cell)} suffix="%" decimals={0} />}
                </div>
              )
            })}
          </div>
        ) : 'Not mentioned'}
      </TooltipContent>
    </Tooltip>
  )
}

/** Own brand first, then by average visibility across the groups. */
function orderBrands(data: BrandRankings): RankingBrand[] {
  const avg = (b: RankingBrand) => data.rows.reduce((s, r) => s + (r.cells[b.id]?.visibility ?? 0), 0) / Math.max(1, data.rows.length)
  return [...data.brands].sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || avg(b) - avg(a))
}

type Axis = { id: string; label: React.ReactNode; title: string }

export function PerformanceMatrix(filters: RankingFilters) {
  const card = useRankingsCard(filters)
  const { dimension, metric, data, isLoading, refreshing, page, setPage } = card
  const label = DIMENSION_LABEL[dimension]
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null)

  const matrix = useMemo(() => {
    if (!data) return null
    const brands = orderBrands(data)
    const brandsDown = dimension === 'platform'
    const groupAxis = (r: RankingRow): Axis => ({ id: r.id, label: <GroupLabel dimension={dimension} name={r.name} />, title: r.name })
    const brandAxis = (b: RankingBrand): Axis => ({ id: b.id, label: <BrandLabel b={b} />, title: b.name })
    const rowsById = new Map(data.rows.map((r) => [r.id, r]))
    return {
      rows: brandsDown ? brands.map(brandAxis) : data.rows.map(groupAxis),
      cols: brandsDown ? data.rows.map(groupAxis) : brands.map(brandAxis),
      rowHeader: brandsDown ? 'Brand' : label,
      cell: (rowId: string, colId: string) =>
        brandsDown ? rowsById.get(colId)?.cells[rowId] : rowsById.get(rowId)?.cells[colId],
    }
  }, [data, dimension, label])

  // A sort belongs to the columns it was set on; a new dimension starts unsorted.
  const [sortedFor, setSortedFor] = useState(dimension)
  if (sortedFor !== dimension) { setSortedFor(dimension); setSort(null) }

  const rows = useMemo(() => {
    if (!matrix) return []
    if (!sort) return matrix.rows
    const m = METRICS[metric]
    const val = (r: Axis) => metricValue(metric, matrix.cell(r.id, sort.col))
    // Blanks sink to the bottom whichever way the column is sorted.
    return [...matrix.rows].sort((a, b) => {
      const x = val(a), y = val(b)
      if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0)
      return sort.dir * m.order * (x - y)
    })
  }, [matrix, sort, metric])

  const onSort = (col: string) => {
    setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null))
    setPage(1)
  }

  const average = (colId: string) => {
    const vals = (matrix?.rows ?? []).map((r) => metricValue(metric, matrix!.cell(r.id, colId))).filter((v): v is number => v != null)
    return vals.length ? METRICS[metric].format(vals.reduce((s, v) => s + v, 0) / vals.length) : '-'
  }

  const sticky = 'sticky left-0 z-10 bg-card'

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader
        divided
        actions={
          <>
            <Legend metric={metric} />
            <RankingControls {...card} />
          </>
        }
      >
        <CardTitle
          info={
            <InfoTip title="Performance Matrix">
              Every tracked brand against every {label.toLowerCase()}, shaded on the metric selected: visibility is the share of
              answers that mention the brand, share of voice its share of all brand mentions, position where it is named on
              average (1 is first), sentiment a 0 to 100 score.
              Position and sentiment are left blank for a brand in under {MIN_VISIBILITY}% of answers. Click a column to sort by it;
              hover a cell for every figure and their change on the previous period.
            </InfoTip>
          }
        >
          Performance Matrix
        </CardTitle>
        <CardDescription>Every tracked brand scored on each {label.toLowerCase()}, so you can see where each one is strong</CardDescription>
      </CardHeader>

      {isLoading || !matrix ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-2">
              <Skeleton className="h-5 w-48 shrink-0" />
              {Array.from({ length: 6 }, (_, j) => <Skeleton key={j} className="h-10 flex-1" />)}
            </div>
          ))}
        </div>
      ) : !matrix.rows.length || !matrix.cols.length ? (
        <EmptyState variant="section" icon={TableCellsIcon} title="No brand mentions in this period" />
      ) : (
        <>
          <Refreshing active={refreshing} className="min-w-0">
          <Table style={{ minWidth: `${220 + matrix.cols.length * 120}px` }}>
            <TableHeader>
              <TableRow>
                <TableHead className={cn(sticky, 'w-56 min-w-56')}>{matrix.rowHeader}</TableHead>
                {matrix.cols.map((c) => (
                  <TableHead key={c.id} className="min-w-28">
                    <button
                      type="button"
                      onClick={() => onSort(c.id)}
                      className="flex w-full items-center justify-center gap-1"
                      title={`Sort by ${c.title}`}
                    >
                      <span className="min-w-0 max-w-32 [&>span]:justify-center">{c.label}</span>
                      {sort?.col === c.id && (sort.dir === 1 ? <ChevronDownIcon className="size-4 shrink-0" /> : <ChevronUpIcon className="size-4 shrink-0" />)}
                    </button>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className={cn(sticky, 'w-56 min-w-56 max-w-56')}>{r.label}</TableCell>
                  {matrix.cols.map((c) => (
                    <TableCell key={c.id} className="px-1.5 py-1">
                      <ValueCell metric={metric} cell={matrix.cell(r.id, c.id)} title={`${r.title} · ${c.title}`} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className={cn(sticky, 'font-medium')}>Average</TableCell>
                {matrix.cols.map((c) => (
                  <TableCell key={c.id} className="text-center font-medium tabular-nums">{average(c.id)}</TableCell>
                ))}
              </TableRow>
            </TableFooter>
          </Table>
          </Refreshing>
          <Pager page={page} pageSize={PAGE_SIZE} total={rows.length} onPage={setPage} noun={dimension === 'platform' ? 'brands' : `${label.toLowerCase()}s`} className="shrink-0 border-t border-border px-5 py-3" />
        </>
      )}
    </Card>
  )
}
