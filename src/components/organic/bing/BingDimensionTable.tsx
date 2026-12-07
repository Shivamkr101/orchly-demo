'use client'

import React, { useMemo } from 'react'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { useBingDimension, type BingDimRow, type OrganicFilters } from '../report/useOrganicData'
import { DIM_INFO } from '../shared/columnInfo'
import { PickValue, dimLabel, searchMetricColumns } from '../shared/metricColumns'
import { tableState } from '../shared/queries'

const DIM_LABEL = { query: 'Keyword', page: 'Page' } as const

// Bing per-query / per-page table. Bing gives no country/device, and no period-over-period change,
// so this is a simpler table than the GSC one (client-paginated over the top rows the route returns).
export const BingDimensionTable: React.FC<{
  workspaceSlug: string
  filters: OrganicFilters
  dim: 'query' | 'page'
  onPickValue?: (dim: 'query' | 'page', value: string) => void
}> = ({ workspaceSlug, filters, dim, onPickValue }) => {
  const query = useBingDimension(workspaceSlug, filters, { dim })
  const { data } = query
  const { loading, refreshing } = tableState(query)
  // Bing reports keyword and page stats apart, so the other field's filters cannot narrow this table.
  const ignored = (data?.ignored ?? []).filter((f) => f !== dim)
  const rows = data?.rows ?? []
  const isPath = dim === 'page'

  const columns = useMemo<ColumnDef<BingDimRow, unknown>[]>(() => [
    {
      id: 'key', accessorKey: dim, header: DIM_LABEL[dim], enableHiding: false, size: 380, minSize: 160,
      meta: { label: DIM_LABEL[dim], info: DIM_INFO[dim] },
      cell: ({ row }) => (
        <PickValue onPick={() => onPickValue?.(dim, row.original[dim] ?? '')}>{dimLabel(row.original[dim] ?? '', isPath)}</PickValue>
      ),
    },
    // Each value with its change on the period before (worked out on the server).
    ...searchMetricColumns<BingDimRow>(),
  ], [dim, isPath, onPickValue])

  const onExport = () => exportToCsv(`bing-${dim}`, [
    { key: dim, label: DIM_LABEL[dim] }, { key: 'clicks', label: 'Clicks' }, { key: 'impressions', label: 'Impressions' },
    { key: 'ctr', label: 'CTR %' }, { key: 'position', label: 'Position' },
  ], rows.map((r) => ({ ...r, ctr: (r.ctr * 100).toFixed(2) })))

  return (
    <DataTable
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => String(r[dim])}
      pagination="client"
      searchable
      pageSize={25}
      pinFirstColumn
      empty={{ title: 'No Bing data yet', description: 'It arrives after the daily sync runs.' }}
      toolbar={
        <div className="flex items-baseline gap-3">
          <h3 className="heading-section">{DIM_LABEL[dim]}s</h3>
          {ignored.length > 0 && (
            <span className="text-xs text-muted-foreground">{ignored.map((f) => DIM_LABEL[f as 'query' | 'page']).join(' and ')} filters do not apply to Bing {DIM_LABEL[dim].toLowerCase()}s</span>
          )}
        </div>
      }
      toolbarRight={<ExportButton onClick={onExport} />}
    />
  )
}
