'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { Pager } from '@/components/ui/pager'
import { Progress } from '@/components/ui/progress'
import { ChartTypeToggle } from '@/components/ui/charts/chart-type-toggle'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SeriesToggle } from './series-toggle'
import { useSeriesColors } from './use-series-colors'
import { TimeSeriesChart, type ChartAxis, type ChartSeries } from './cartesian'
import { GRAIN_OPTIONS, type Formatter, type Grain } from './format'

/*
 * A trend chart with the table that picks its series beside it: tick a brand, a domain or a
 * product on the right and it is plotted on the left. Colour follows selection order, so the first
 * thing ticked is blue.
 *
 *   <SeriesPickerChart title="Visibility over time" rows={brands} data={rows} max={5}
 *     selected={sel} onSelectedChange={setSel} format="percent" />
 */

type ChartKind = 'area' | 'bar' | 'line'

export interface PickerRow {
  key: string
  label: React.ReactNode
  /** The series name in the tooltip; defaults to the label when it is a string. */
  name?: string
  /** 16px mark before the label (a favicon, a product image). */
  icon?: React.ReactNode
  /** The value column, already formatted. */
  value: React.ReactNode
  /** The value bar, 0 to 100. */
  bar?: number
}

export function SeriesPickerChart({
  title, description, rows, data, xKey = 'date', xFormat, selected, onSelectedChange, max = 5,
  nameHeader, valueHeader, format, yDomain, reversed, yLabel, stackedBars, defaultType = 'bar', types = ['bar', 'line'],
  grain, empty = 'Nothing selected', pageSize = 6, tooltipSort,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  rows: PickerRow[]
  /** One row per bucket, a column per row key. */
  data: object[]
  xKey?: string
  xFormat?: (v: string) => string
  selected: string[]
  onSelectedChange: (keys: string[]) => void
  /** Most series plotted at once. */
  max?: number
  nameHeader: string
  valueHeader: string
  format?: Formatter
  yDomain?: ChartAxis['domain']
  reversed?: boolean
  yLabel?: string
  /** Bars stack (parts of one total) rather than group. */
  stackedBars?: boolean
  defaultType?: ChartKind
  /** The chart types offered in the toggle, first one leftmost. */
  types?: readonly ChartKind[]
  grain?: { value: Grain; onChange: (g: Grain) => void }
  empty?: string
  /** The sentence under the empty title: what fills this chart. */
  pageSize?: number
  tooltipSort?: 'asc' | 'desc'
}) {
  const [page, setPage] = React.useState(1)
  const [type, setType] = React.useState<ChartKind>(defaultType)
  React.useEffect(() => { setType(defaultType) }, [defaultType])
  const rowsKey = rows.map((r) => r.key).join('|')
  React.useEffect(() => { setPage(1) }, [rowsKey])

  const toggle = (key: string) => {
    if (selected.includes(key)) onSelectedChange(selected.filter((k) => k !== key))
    else if (selected.length < max) onSelectedChange([...selected, key])
  }
  const colorOf = useSeriesColors(selected)
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const series: ChartSeries[] = selected.filter((k) => byKey.has(k)).map((k) => {
    const r = byKey.get(k)!
    return { key: k, label: r.name ?? (typeof r.label === 'string' ? r.label : k), color: colorOf(k), icon: r.icon, format }
  })
  const paged = rows.slice((page - 1) * pageSize, page * pageSize)

  return (
    <Card>
      <div className="flex flex-col lg:flex-row">
        <div className="min-w-0 flex-1 p-card lg:border-r lg:border-border">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-1.5">{title}</CardTitle>
              {description && <CardDescription>{description}</CardDescription>}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {grain && (
                <Select value={grain.value} onValueChange={(v) => grain.onChange(v as Grain)}>
                  <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {GRAIN_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              <ChartTypeToggle
                value={type}
                onChange={setType}
                types={types}
                barTitle={stackedBars ? 'Stacked bar chart' : undefined}
              />
            </div>
          </div>
          <TimeSeriesChart
            type={type}
            data={series.length ? data : []}
            xKey={xKey}
            xFormat={xFormat}
            series={series}
            stacked={stackedBars && type === 'bar'}
            yFormat={format}
            yDomain={yDomain}
            reversed={reversed}
            yLabel={yLabel}
            tooltipSort={tooltipSort}
            height="lg"
            empty={empty}
          />
        </div>

        <div className="flex shrink-0 flex-col border-t border-border lg:w-90 lg:border-t-0">
          <div className="relative max-h-112.5 min-h-0 flex-1 overflow-auto lg:max-h-none">
            <Table className="table-fixed">
              <TableHeader sticky>
                <TableRow>
                  <TableHead className="w-12" />
                  <TableHead>{nameHeader}</TableHead>
                  <TableHead className="w-30 text-right">{valueHeader}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paged.map((r) => {
                  const on = selected.includes(r.key)
                  const can = on || selected.length < max
                  return (
                    <TableRow key={r.key} className={cn('cursor-pointer', !can && 'cursor-not-allowed opacity-50')} onClick={() => can && toggle(r.key)}>
                      <TableCell>
                        <SeriesToggle color={colorOf(r.key)} checked={on} onCheckedChange={() => can && toggle(r.key)} disabled={!can} />
                      </TableCell>
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-2">
                          {r.icon}
                          <span className="min-w-0 truncate text-sm text-foreground">{r.label}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {r.bar != null && <Progress value={r.bar} className="max-w-16 flex-1" />}
                          <span className="w-12 text-right text-sm tabular-nums text-foreground">{r.value}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} pageSize={pageSize} total={rows.length} onPage={setPage} className="border-t border-border px-4 py-3" />
        </div>
      </div>
    </Card>
  )
}
