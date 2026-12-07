'use client'

import React, { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { SegmentedControl } from '@/components/ui/segmented'
import { DEFAULT_GA_EVENTS_VIEW, useGaEvents, type OrganicFilters, type GaEventRow } from './useOrganicData'
import { DimText } from '../shared/metricColumns'
import { fmt, fmtRev, TrendBadge } from '../shared/tableCells'
import { DIM_INFO, GA_INFO } from '../shared/columnInfo'
import { tableState } from '../shared/queries'
import { ALL_ROWS } from '../shared/tableSearch'

export const GaEventsTable: React.FC<{ workspaceSlug: string; filters: OrganicFilters; headerRight?: React.ReactNode }> = ({ workspaceSlug, filters, headerRight }) => {
  const [keyOnly, setKeyOnly] = useState(DEFAULT_GA_EVENTS_VIEW.keyOnly)

  // A property has a few dozen events, so the table loads them whole and searches them in the browser.
  const query = useGaEvents(workspaceSlug, filters, { keyOnly, page: 0, pageSize: ALL_ROWS })
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: GaEventRow[] = data?.rows ?? []

  const columns = useMemo<TableColumn<GaEventRow>[]>(() => [
    {
      id: 'dim', accessorKey: 'dim', header: 'Event', enableSorting: false, enableHiding: false, size: 340, minSize: 180, meta: { label: 'Event', info: DIM_INFO.event },
      cell: ({ row }) => <DimText emphasis>{row.original.dim || '(not set)'}</DimText>,
    },
    {
      id: 'event_count', accessorKey: 'event_count', header: 'Count', enableSorting: false, size: 140, meta: { align: 'right', label: 'Count', info: GA_INFO.event_count },
      cell: ({ row }) => <div className="flex items-center justify-end gap-1.5"><span className="font-medium text-foreground">{fmt(row.original.event_count)}</span><TrendBadge change={row.original.event_count_change} /></div>,
    },
    {
      id: 'revenue', accessorKey: 'revenue', header: 'Revenue', enableSorting: false, size: 130, meta: { align: 'right', label: 'Revenue', info: GA_INFO.revenue },
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.revenue > 0 ? fmtRev(row.original.revenue) : '–'}</span>,
    },
    {
      id: 'is_key_event', accessorKey: 'is_key_event', header: 'Type', enableSorting: false, size: 130, meta: { align: 'right', label: 'Type', info: GA_INFO.is_key_event },
      cell: ({ row }) => row.original.is_key_event
        ? <Badge tone="green">Conversion</Badge>
        : <span className="text-xs text-muted-foreground">Event</span>,
    },
  ], [])

  const onExport = () => exportToCsv('ga-events', [{ key: 'dim', label: 'Event' }, { key: 'event_count', label: 'Count' }, { key: 'revenue', label: 'Revenue' }, { key: 'is_key_event', label: 'Key event' }], rows)

  const toolbar = (
    <>
      {headerRight}
      <SegmentedControl
        size="sm"
        value={keyOnly ? 'key' : 'all'}
        onChange={(v) => setKeyOnly(v === 'key')}
        options={[
          { value: 'all', label: 'All events' },
          { value: 'key', label: 'Conversions only' },
        ]}
      />
    </>
  )

  return (
    <DataTable<GaEventRow>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => r.dim}
      pagination="client"
      pageSize={25}
      searchable
      searchPlaceholder="Search events…"
      pinFirstColumn
      empty={{ title: 'No events in this period', description: 'GA4 events you have marked as conversions are listed here.' }}
      toolbar={toolbar}
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
