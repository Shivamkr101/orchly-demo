'use client'

import React, { useMemo, useState } from 'react'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { useCombinedDimension, type OrganicFilters, type CombinedRow } from './useOrganicData'
import { DEFAULT_DIMENSION_VIEW } from '../gsc/useGscData'
import { DIM_INFO } from '../shared/columnInfo'
import { DimText, combinedMetricColumns, dimLabel } from '../shared/metricColumns'
import { tableState, useResettablePage } from '../shared/queries'
import { ALL_ROWS, useServerSearch, withSearch } from '../shared/tableSearch'
import { countryName } from '../overview/countries'

const SORTABLE = new Set<string>(['clicks', 'impressions', 'ctr', 'position', 'sessions', 'users', 'conversions', 'revenue'])
const DIM_LABEL: Record<string, string> = { page: 'Page', country: 'Country', device: 'Device' }
/* The empty line has to name the dimension on screen: "no pages" and "no countries" send you to different places. */
const DIM_NOUN: Record<string, string> = { page: 'pages', country: 'countries', device: 'devices' }
const EXPORT_COLS = ['clicks', 'impressions', 'ctr', 'position', 'sessions', 'users', 'conversions', 'revenue']

interface Props {
  workspaceSlug: string
  filters: OrganicFilters
  dimension: 'page' | 'country' | 'device'
  headerRight?: React.ReactNode
}

export const CombinedDimensionTable: React.FC<Props> = ({ workspaceSlug, filters, dimension, headerRight }) => {
  const [sort, setSort] = useState<{ metric: string; dir: 'asc' | 'desc' }>({ metric: DEFAULT_DIMENSION_VIEW.sortMetric, dir: DEFAULT_DIMENSION_VIEW.sortDir })
  const [pageSize, setPageSize] = useState(DEFAULT_DIMENSION_VIEW.pageSize)
  // Pages page on the server, so search does too; countries and devices load whole.
  const serverSearch = dimension === 'page'
  const { search, onSearchChange } = useServerSearch()
  const [page, setPage] = useResettablePage(JSON.stringify([dimension, filters, sort, search]))

  const query = useCombinedDimension(workspaceSlug, serverSearch ? withSearch(filters, 'page', search) : filters, {
    dimension, sortMetric: sort.metric, sortDir: sort.dir, page: serverSearch ? page : 0, pageSize: serverSearch ? pageSize : ALL_ROWS,
  })
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: CombinedRow[] = data?.rows ?? []
  const total = data?.total ?? 0
  const isPath = dimension === 'page'

  const columns = useMemo<TableColumn<CombinedRow>[]>(() => [
    {
      id: 'dim', accessorFn: (r) => (dimension === 'country' ? countryName(r.dim) : r.dim), header: DIM_LABEL[dimension], enableSorting: false, enableHiding: false, size: 320, minSize: 180, meta: { label: DIM_LABEL[dimension], info: DIM_INFO[dimension] },
      cell: ({ row }) => <DimText>{dimension === 'country' ? countryName(row.original.dim) : dimLabel(row.original.dim, isPath)}</DimText>,
    },
    ...combinedMetricColumns<CombinedRow>(),
  ], [dimension, isPath])

  const onExport = () => exportToCsv(`combined-${dimension}`, [{ key: 'dim', label: DIM_LABEL[dimension] }, ...EXPORT_COLS.map((k) => ({ key: k, label: k }))], rows)

  return (
    <DataTable<CombinedRow>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => r.dim}
      {...(serverSearch
        ? { pagination: 'server' as const, pageSize, onPageSizeChange: setPageSize, page, total, onPageChange: setPage, onSearchChange }
        : { pagination: 'client' as const, pageSize: 25 })}
      searchable
      searchPlaceholder={`Search ${DIM_NOUN[dimension]}…`}
      onSortChange={(s) => { if (!s) setSort({ metric: 'clicks', dir: 'desc' }); else if (SORTABLE.has(s.colId)) setSort({ metric: s.colId, dir: s.dir }) }}
      initialSort={{ colId: sort.metric, dir: sort.dir }}
      pinFirstColumn
      empty={{
        title: `No ${DIM_NOUN[dimension]} for this period`,
        description: 'Neither Search Console nor Analytics has rows for the selected dates. Try a wider date range.',
      }}
      toolbar={headerRight}
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
