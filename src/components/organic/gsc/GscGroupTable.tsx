'use client'

import React, { useMemo } from 'react'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { useGscGroup, type GscFilters, type GroupRow } from './useGscData'
import { DIM_INFO } from '../shared/columnInfo'
import { DimText, searchMetricColumns } from '../shared/metricColumns'
import { tableState } from '../shared/queries'

interface Props {
  workspaceSlug: string
  filters: GscFilters
  by: 'cluster' | 'group'
  headerRight?: React.ReactNode
}

export const GscGroupTable: React.FC<Props> = ({ workspaceSlug, filters, by, headerRight }) => {
  const query = useGscGroup(workspaceSlug, filters, by)
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: GroupRow[] = data?.rows ?? []
  const label = by === 'cluster' ? 'Topic Cluster' : 'Content Group'

  const columns = useMemo<TableColumn<GroupRow>[]>(() => [
    {
      id: 'name', accessorKey: 'name', header: label, enableSorting: false, enableHiding: false, size: 320, minSize: 160, meta: { label, info: DIM_INFO[by] },
      cell: ({ row }) => <DimText emphasis>{row.original.name}</DimText>,
    },
    ...searchMetricColumns<GroupRow>(),
  ], [label, by])

  const onExport = () => exportToCsv(`gsc-${by}`, [
    { key: 'name', label }, { key: 'clicks', label: 'Clicks' }, { key: 'impressions', label: 'Impressions' },
    { key: 'ctr', label: 'CTR %' }, { key: 'position', label: 'Position' },
  ], rows.map((r) => ({ ...r, ctr: (r.ctr * 100).toFixed(2) })))

  return (
    <DataTable<GroupRow>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => r.id}
      pagination="client"
      searchable
      pageSize={25}
      initialSort={{ colId: 'clicks', dir: 'desc' }}
      pinFirstColumn
      empty={{
        title: by === 'cluster' ? 'No topic clusters yet' : 'No content groups yet',
        description: 'Define them in Organic settings to compare groups of pages side by side.',
      }}
      toolbar={headerRight}
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
