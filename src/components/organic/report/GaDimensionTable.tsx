'use client'

import React, { useMemo, useState } from 'react'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { DEFAULT_GA_DIMENSION_VIEW, useGaDimension, type OrganicFilters, type GaDimRow } from './useOrganicData'
import { DIM_INFO } from '../shared/columnInfo'
import { DimText, gaMetricColumns } from '../shared/metricColumns'
import { tableState, useResettablePage } from '../shared/queries'
import { ALL_ROWS, useServerSearch, withSearch } from '../shared/tableSearch'

type Metric = 'sessions' | 'users' | 'views' | 'conversions' | 'revenue'
const SORTABLE = new Set<string>(['sessions', 'users', 'views', 'conversions', 'revenue'])
const DIM_LABEL: Record<string, string> = { page: 'Page', source: 'Source', medium: 'Medium', channel: 'Channel', country: 'Country', device: 'Device' }
/* The empty line has to name the dimension on screen: "no pages" and "no channels" send you to different places. */
const DIM_NOUN: Record<string, string> = { page: 'pages', source: 'sources', medium: 'mediums', channel: 'channels', country: 'countries', device: 'devices' }

interface Props {
  workspaceSlug: string
  filters: OrganicFilters
  dimension: 'page' | 'source' | 'medium' | 'channel' | 'country' | 'device'
  headerRight?: React.ReactNode
}

export const GaDimensionTable: React.FC<Props> = ({ workspaceSlug, filters, dimension, headerRight }) => {
  const [sort, setSort] = useState<{ metric: Metric; dir: 'asc' | 'desc' }>({ metric: DEFAULT_GA_DIMENSION_VIEW.sortMetric as Metric, dir: DEFAULT_GA_DIMENSION_VIEW.sortDir })
  const [pageSize, setPageSize] = useState(DEFAULT_GA_DIMENSION_VIEW.pageSize)
  // Pages and sources page on the server, so search does too; the short lists load whole.
  const searchField = dimension === 'page' ? 'page' : dimension === 'source' ? 'source' : null
  const { search, onSearchChange } = useServerSearch()
  const [page, setPage] = useResettablePage(JSON.stringify([dimension, filters, sort, search]))

  const query = useGaDimension(workspaceSlug, searchField ? withSearch(filters, searchField, search) : filters, {
    dimension, sortMetric: sort.metric, sortDir: sort.dir, page: searchField ? page : 0, pageSize: searchField ? pageSize : ALL_ROWS,
  })
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: GaDimRow[] = data?.rows ?? []
  const total = data?.total ?? 0

  const columns = useMemo<TableColumn<GaDimRow>[]>(() => [
    {
      id: 'dim', accessorKey: 'dim', header: DIM_LABEL[dimension], enableSorting: false, enableHiding: false, size: 320, minSize: 160, meta: { label: DIM_LABEL[dimension], info: DIM_INFO[dimension] },
      cell: ({ row }) => <DimText>{row.original.dim || '(not set)'}</DimText>,
    },
    ...gaMetricColumns<GaDimRow>(),
  ], [dimension])

  const onExport = () => exportToCsv(`ga-${dimension}`, [
    { key: 'dim', label: DIM_LABEL[dimension] }, { key: 'sessions', label: 'Sessions' }, { key: 'users', label: 'Users' },
    { key: 'views', label: 'Views' }, { key: 'conversions', label: 'Conversions' }, { key: 'revenue', label: 'Revenue' },
  ], rows)

  return (
    <DataTable<GaDimRow>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => r.dim}
      {...(searchField
        ? { pagination: 'server' as const, pageSize, onPageSizeChange: setPageSize, page, total, onPageChange: setPage, onSearchChange }
        : { pagination: 'client' as const, pageSize: 25 })}
      searchable
      searchPlaceholder={`Search ${DIM_NOUN[dimension]}…`}
      onSortChange={(s) => { if (!s) setSort({ metric: 'sessions', dir: 'desc' }); else if (SORTABLE.has(s.colId)) setSort({ metric: s.colId as Metric, dir: s.dir }) }}
      initialSort={{ colId: sort.metric, dir: sort.dir }}
      pinFirstColumn
      empty={{
        title: `No ${DIM_NOUN[dimension]} for this period`,
        description: 'Analytics recorded no sessions for the selected dates. Try a wider date range.',
      }}
      toolbar={headerRight}
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
