'use client'

import React, { useMemo } from 'react'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { useGaGroup, type OrganicFilters, type GaGroupRow } from './useOrganicData'
import { DIM_INFO } from '../shared/columnInfo'
import { DimText, gaMetricColumns } from '../shared/metricColumns'
import { tableState } from '../shared/queries'

/** GA4 metrics aggregated per Content Group (page-path rules from gsc_content_groups). */
export const GaGroupTable: React.FC<{ workspaceSlug: string; filters: OrganicFilters; headerRight?: React.ReactNode }> = ({ workspaceSlug, filters, headerRight }) => {
  const query = useGaGroup(workspaceSlug, filters)
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: GaGroupRow[] = data?.rows ?? []

  const columns = useMemo<TableColumn<GaGroupRow>[]>(() => [
    { id: 'name', accessorKey: 'name', header: 'Content Group', enableSorting: false, enableHiding: false, size: 320, minSize: 160, meta: { label: 'Content Group', info: DIM_INFO.group }, cell: ({ row }) => <DimText emphasis>{row.original.name}</DimText> },
    ...gaMetricColumns<GaGroupRow>(),
  ], [])

  const onExport = () => exportToCsv('ga-content-groups', [
    { key: 'name', label: 'Content Group' }, { key: 'sessions', label: 'Sessions' }, { key: 'users', label: 'Users' },
    { key: 'views', label: 'Views' }, { key: 'conversions', label: 'Conversions' }, { key: 'revenue', label: 'Revenue' },
  ], rows)

  return (
    <DataTable<GaGroupRow>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => r.id}
      pagination="client"
      searchable
      pageSize={25}
      initialSort={{ colId: 'sessions', dir: 'desc' }}
      pinFirstColumn
      empty={{ title: 'No content groups yet', description: 'Define them in Organic settings to compare groups of pages side by side.' }}
      toolbar={headerRight}
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
