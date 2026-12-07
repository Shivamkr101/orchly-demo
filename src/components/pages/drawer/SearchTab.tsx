'use client'

import * as React from 'react'
import { KeyIcon } from '@heroicons/react/24/outline'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { Delta } from '@/components/ui/delta'
import { EmptyState } from '@/components/ui/empty-state'
import type { PageDetail, PageQuery } from '@/lib/pages/detail'
import { n0, pct } from './format'

/** The queries the page ranks for, from Search Console. */
export function SearchTab({ data }: { data: PageDetail }) {
  const cols = React.useMemo<ColumnDef<PageQuery, unknown>[]>(() => [
    { id: 'query', accessorFn: (r) => r.query, header: 'Query', size: 380, meta: { label: 'Query' }, cell: ({ row }) => <span className="truncate">{row.original.query}</span> },
    {
      id: 'clicks', accessorFn: (r) => r.clicks, header: 'Clicks', size: 130, sortDescFirst: true, meta: { align: 'right' },
      cell: ({ row }) => <span className="inline-flex items-baseline gap-1.5 tabular-nums">{n0(row.original.clicks)}<Delta value={pct(row.original.clicks, row.original.clicksPrev)} decimals={0} suffix="%" /></span>,
    },
    {
      id: 'impressions', accessorFn: (r) => r.impressions, header: 'Impressions', size: 150, sortDescFirst: true, meta: { align: 'right' },
      cell: ({ row }) => <span className="inline-flex items-baseline gap-1.5 tabular-nums">{n0(row.original.impressions)}<Delta value={pct(row.original.impressions, row.original.impressionsPrev)} decimals={0} suffix="%" /></span>,
    },
    {
      id: 'position', accessorFn: (r) => r.position ?? 999, header: 'Position', size: 130, meta: { align: 'right' },
      cell: ({ row }) => {
        const r = row.original
        return <span className="inline-flex items-baseline gap-1.5 tabular-nums">{r.position?.toFixed(1) ?? '–'}{r.position != null && r.positionPrev != null && <Delta value={r.position - r.positionPrev} decimals={1} lowerIsBetter />}</span>
      },
    },
  ], [])
  if (!data.sources.gsc) return <EmptyState variant="section" icon={KeyIcon} title="Search Console is not connected" description="Connect it to see the queries this page ranks for." />
  return (
    <div className="flex flex-col gap-2">
      <DataTable<PageQuery>
        columns={cols}
        rows={data.queries}
        getRowId={(r) => r.query}
        pagination="client"
        pageSize={25}
        initialSort={{ colId: 'impressions', dir: 'desc' }}
        enableHideColumns={false}
        enableReorder={false}
        empty={{ title: 'No queries in this period', description: 'The page did not show in Google search results.' }}
      />
      {data.queriesTotal > data.queries.length && (
        <p className="text-xs text-muted-foreground">Top {data.queries.length} of {n0(data.queriesTotal)} queries by impressions. Google withholds anonymised queries, so these add up to a little less than the page&apos;s clicks.</p>
      )}
    </div>
  )
}
