'use client'

import React, { useMemo, useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useGscDimension, DEFAULT_DIMENSION_VIEW, type GscFilters, type DimensionRow } from './useGscData'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { DIM_INFO } from '../shared/columnInfo'
import { PickValue, dimLabel, searchMetricColumns } from '../shared/metricColumns'
import { tableState, useResettablePage } from '../shared/queries'
import { ALL_ROWS, useServerSearch, withSearch } from '../shared/tableSearch'
import { countryName } from '../overview/countries'

type Metric = 'clicks' | 'impressions' | 'ctr' | 'position'
const SORTABLE = new Set<string>(['clicks', 'impressions', 'ctr', 'position'])

const KEYWORD_TYPES: { value: string; label: string }[] = [
  { value: 'all', label: 'All keywords' },
  { value: 'question', label: 'Question keywords' },
  { value: 'long_tail', label: 'Long-tail keywords' },
  { value: 'short_tail', label: 'Short-tail keywords' },
  { value: 'comparison', label: 'Comparison keywords' },
  { value: 'commercial', label: 'Commercial keywords' },
]

const DIM_LABEL: Record<string, string> = { query: 'Keyword', page: 'Page', country: 'Country', device: 'Device' }
/* The empty line has to name the dimension on screen: "no keywords" and "no countries" send you to different places. */
const DIM_NOUN: Record<string, string> = { query: 'keywords', page: 'pages', country: 'countries', device: 'devices' }

interface Props {
  workspaceSlug: string
  filters: GscFilters
  dimension: 'query' | 'page' | 'country' | 'device'
  onPickValue?: (dimension: 'query' | 'page' | 'country' | 'device', value: string) => void
  headerRight?: React.ReactNode
}

export const GscDimensionTable: React.FC<Props> = ({ workspaceSlug, filters, dimension, onPickValue, headerRight }) => {
  const [sort, setSort] = useState<{ metric: Metric; dir: 'asc' | 'desc' }>({ metric: DEFAULT_DIMENSION_VIEW.sortMetric as Metric, dir: DEFAULT_DIMENSION_VIEW.sortDir })
  const [keywordType, setKeywordType] = useState('all')
  const [pageSize, setPageSize] = useState(DEFAULT_DIMENSION_VIEW.pageSize)
  // Keywords and pages page on the server, so search does too; countries and devices load whole.
  const serverSearch = dimension === 'query' || dimension === 'page'
  const { search, onSearchChange } = useServerSearch()
  const [page, setPage] = useResettablePage(JSON.stringify([dimension, filters, sort, keywordType, search]))

  const query = useGscDimension(
    workspaceSlug, serverSearch ? withSearch(filters, dimension, search) : filters,
    { dimension, sortMetric: sort.metric, sortDir: sort.dir, page: serverSearch ? page : 0, pageSize: serverSearch ? pageSize : ALL_ROWS, keywordType: dimension === 'query' && keywordType !== 'all' ? keywordType : undefined },
  )
  const { data } = query
  const { loading, refreshing } = tableState(query)
  const rows: DimensionRow[] = data?.rows ?? []
  const total = data?.total ?? 0
  const isPath = dimension === 'page'

  const columns = useMemo<TableColumn<DimensionRow>[]>(() => [
    {
      id: 'dim', accessorFn: (r) => (dimension === 'country' ? countryName(r.dim) : r.dim), header: DIM_LABEL[dimension], enableSorting: false, enableHiding: false, size: 340, minSize: 160,
      meta: { label: DIM_LABEL[dimension], info: DIM_INFO[dimension] },
      cell: ({ row }) => (
        <PickValue onPick={() => onPickValue?.(dimension, row.original.dim)}>{dimension === 'country' ? countryName(row.original.dim) : dimLabel(row.original.dim, isPath)}</PickValue>
      ),
    },
    ...searchMetricColumns<DimensionRow>(),
  ], [dimension, isPath, onPickValue])

  const onExport = () => exportToCsv(`gsc-${dimension}`, [
    { key: 'dim', label: DIM_LABEL[dimension] }, { key: 'clicks', label: 'Clicks' }, { key: 'impressions', label: 'Impressions' },
    { key: 'ctr', label: 'CTR %' }, { key: 'position', label: 'Position' },
  ], rows.map((r) => ({ ...r, ctr: (r.ctr * 100).toFixed(2) })))

  const toolbarRight = (
    <>
      {dimension === 'query' && (
        <Select value={keywordType} onValueChange={setKeywordType}>
          <SelectTrigger size="sm" className="w-48" active={keywordType !== 'all'}><SelectValue /></SelectTrigger>
          <SelectContent>{KEYWORD_TYPES.map((k) => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}</SelectContent>
        </Select>
      )}
      <ExportButton onClick={onExport} />
    </>
  )

  return (
    <DataTable<DimensionRow>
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
      onSortChange={(s) => { if (!s) setSort({ metric: 'clicks', dir: 'desc' }); else if (SORTABLE.has(s.colId)) setSort({ metric: s.colId as Metric, dir: s.dir }) }}
      initialSort={{ colId: sort.metric, dir: sort.dir }}
      pinFirstColumn
      empty={{
        title: `No ${DIM_NOUN[dimension]} for this period`,
        description: 'Search Console returned no rows for the selected dates. Try a wider date range.',
        filtered: dimension === 'query' && keywordType !== 'all',
        onClear: () => setKeywordType('all'),
      }}
      toolbar={headerRight}
      toolbarRight={toolbarRight}
    />
  )
}
