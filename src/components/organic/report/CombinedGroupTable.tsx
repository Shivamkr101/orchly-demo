'use client'

import React, { useMemo } from 'react'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { useCombinedGroup, type OrganicFilters, type CombinedGroupRow } from './useOrganicData'
import { DIM_INFO } from '../shared/columnInfo'
import { DimText, combinedMetricColumns } from '../shared/metricColumns'
import { tableState } from '../shared/queries'

const EXPORT_COLS = ['clicks', 'impressions', 'ctr', 'position', 'sessions', 'users', 'conversions', 'revenue']

/** GSC + GA4 metrics side by side, aggregated per Content Group (page-path rules). */
export const CombinedGroupTable: React.FC<{ workspaceSlug: string; filters: OrganicFilters; headerRight?: React.ReactNode }> = ({ workspaceSlug, filters, headerRight }) => {
  const query = useCombinedGroup(workspaceSlug, filters)
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: CombinedGroupRow[] = data?.rows ?? []

  const columns = useMemo<TableColumn<CombinedGroupRow>[]>(() => [
    { id: 'name', accessorKey: 'name', header: 'Content Group', enableSorting: false, enableHiding: false, size: 320, minSize: 180, meta: { label: 'Content Group', info: DIM_INFO.group }, cell: ({ row }) => <DimText>{row.original.name}</DimText> },
    ...combinedMetricColumns<CombinedGroupRow>(),
  ], [])

  const onExport = () => exportToCsv('combined-content-groups', [{ key: 'name', label: 'Content Group' }, ...EXPORT_COLS.map((k) => ({ key: k, label: k }))], rows)

  return (
    <DataTable<CombinedGroupRow>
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
      empty={{ title: 'No content groups yet', description: 'Define them in Organic settings to compare groups of pages side by side.' }}
      toolbar={headerRight}
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
