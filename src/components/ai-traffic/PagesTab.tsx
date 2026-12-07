'use client'

import React, { useCallback, useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDebounce } from 'use-debounce'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { PageBody } from '@/components/ui/page'
import { ExportButton, exportToCsv } from '@/components/ui/data-table'
import { ChangePill, textHeader } from './cells'
import { BOT_TYPE_STYLES } from '@/lib/ai-traffic/bot-types'
import type { PageBreakdownRow } from '@/lib/ai-traffic/pages'
import { aiTrafficDomainQuery, aiTrafficPagesQuery, fetchAllPages, useTrafficFilters, DEFAULT_PAGES_VIEW } from './queries'

type CountKey = 'aiCitation' | 'aiAgent' | 'aiTraining' | 'aiIndexing' | 'searchIndexing' | 'humanReferral' | 'total'
type ChangeKey = `${CountKey}Change`

/**
 * The six visitor kinds, in the order they appear as columns. Labels and hints come from the shared
 * bot-type catalogue so a column here means exactly what the same name means in the pie chart and the
 * traffic log; 'total' is the only one defined locally because it is a sum, not a bot type.
 */
const COLUMNS: { key: CountKey; changeKey: ChangeKey; label: string; hint: string; width: number }[] = [
  { key: 'aiCitation', changeKey: 'aiCitationChange', label: 'AI Citations', hint: BOT_TYPE_STYLES['AI Citation'].description, width: 160 },
  { key: 'aiAgent', changeKey: 'aiAgentChange', label: 'AI Agents', hint: BOT_TYPE_STYLES['AI Agent'].description, width: 140 },
  { key: 'aiIndexing', changeKey: 'aiIndexingChange', label: 'AI Indexing', hint: BOT_TYPE_STYLES['AI Indexing'].description, width: 150 },
  { key: 'aiTraining', changeKey: 'aiTrainingChange', label: 'AI Training', hint: BOT_TYPE_STYLES['AI Training'].description, width: 150 },
  { key: 'searchIndexing', changeKey: 'searchIndexingChange', label: 'Search Indexing', hint: BOT_TYPE_STYLES['Search Indexing'].description, width: 165 },
  { key: 'humanReferral', changeKey: 'humanReferralChange', label: 'Human Referrals', hint: BOT_TYPE_STYLES['Human Visit'].description, width: 180 },
  { key: 'total', changeKey: 'totalChange', label: 'Total', hint: 'Every visit recorded on this page in the selected range, bots and people together.', width: 150 },
]

const countCell = (key: CountKey, changeKey: ChangeKey) =>
  function CountCell({ row }: { row: { original: PageBreakdownRow } }) {
    return (
      <div className="flex items-center justify-end gap-1.5">
        {/* A zero is noise next to a real number, so it stays grey and the change pill is dropped. */}
        <span className={row.original[key] > 0 ? 'text-foreground' : 'text-muted-foreground'}>{row.original[key].toLocaleString()}</span>
        {row.original[key] > 0 ? <ChangePill v={row.original[changeKey]} /> : null}
      </div>
    )
  }

interface PagesTabProps {
  workspaceSlug: string
  sampleMode: boolean
}

/**
 * Every page AI bots, search crawlers or AI-referred people reached, sorted, searched and paged on
 * the server, so a site with thousands of crawled pages is never cut off.
 * A filter, search, sort or page change keeps the current rows on screen until the new ones land.
 */
export function PagesTab({ workspaceSlug, sampleMode }: PagesTabProps) {
  const filters = useTrafficFilters()
  const [searchInput, setSearchInput] = useState('')
  const [search] = useDebounce(searchInput.trim(), 300)
  const [sort, setSort] = useState<{ colId: string; dir: 'asc' | 'desc' }>({ colId: DEFAULT_PAGES_VIEW.sort, dir: DEFAULT_PAGES_VIEW.dir })
  const [pageSize, setPageSize] = useState(DEFAULT_PAGES_VIEW.pageSize)

  // The page belongs to the filters it was picked under: any change reads as page one in the same
  // render, so there is no second request for the old page.
  const resetKey = [filters.platform, filters.startDate, filters.endDate, search, sort.colId, sort.dir, pageSize].join('|')
  const [paging, setPaging] = useState({ key: resetKey, page: 0 })
  const page = paging.key === resetKey ? paging.page : 0

  const view = { sort: sort.colId, dir: sort.dir, search, page, pageSize }
  const q = useQuery({ ...aiTrafficPagesQuery(workspaceSlug, filters, view, sampleMode), enabled: sampleMode || !!workspaceSlug, placeholderData: keepPreviousData })
  const domainQ = useQuery({ ...aiTrafficDomainQuery(workspaceSlug, sampleMode), enabled: !sampleMode && !!workspaceSlug })
  const rows = q.data?.pages ?? []
  const domain = domainQ.data ?? null

  const baseUrl = domain ? `https://${domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}` : ''

  const columns = useMemo<ColumnDef<PageBreakdownRow, unknown>[]>(() => [
    {
      id: 'path', accessorKey: 'path', enableHiding: false, size: 380, minSize: 200, meta: { label: 'Page' },
      header: textHeader('Page', 'A page on your site that AI bots, search crawlers or AI-referred visitors reached.'),
      cell: ({ row }) => {
        const path = row.original.path
        const href = path.startsWith('http') ? path : baseUrl ? `${baseUrl}${path.startsWith('/') ? path : `/${path}`}` : null
        return href
          ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-foreground hover:text-interactive hover:underline truncate block max-w-105" title={path}>{path}</a>
          : <span className="text-foreground truncate block max-w-105" title={path}>{path}</span>
      },
    },
    ...COLUMNS.map(({ key, changeKey, label, hint, width }) => ({
      id: key, accessorKey: key, size: width, sortDescFirst: true,
      meta: { align: 'right' as const, label },
      header: textHeader(label, hint),
      cell: countCell(key, changeKey),
    })),
  ], [baseUrl])

  const onExport = useCallback(async () => exportToCsv('ai-traffic-pages', [
    { key: 'path', label: 'Page' },
    { key: 'aiCitation', label: 'AI Citations' },
    { key: 'aiCitationChange', label: 'AI Assistant change %' },
    { key: 'aiAgent', label: 'AI Agents' },
    { key: 'aiAgentChange', label: 'AI Agents change %' },
    { key: 'aiIndexing', label: 'AI Indexing' },
    { key: 'aiIndexingChange', label: 'AI Search change %' },
    { key: 'aiTraining', label: 'AI Training' },
    { key: 'aiTrainingChange', label: 'AI Training change %' },
    { key: 'searchIndexing', label: 'Search Indexing' },
    { key: 'searchIndexingChange', label: 'Search Engine change %' },
    { key: 'humanReferral', label: 'Human Referrals' },
    { key: 'humanReferralChange', label: 'Human Referrals change %' },
    { key: 'total', label: 'Total' },
    { key: 'totalChange', label: 'Total change %' },
  ], await fetchAllPages(workspaceSlug, filters, view, sampleMode)), [workspaceSlug, filters, view.sort, view.dir, view.search, sampleMode]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PageBody>
      <DataTable<PageBreakdownRow>
        columns={columns}
        rows={rows}
        loading={q.isLoading}
        refreshing={q.isFetching && q.isPlaceholderData}
        getRowId={(r) => r.path}
        pagination="server"
        page={page}
        total={q.data?.total ?? 0}
        onPageChange={(p) => setPaging({ key: resetKey, page: p })}
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        initialSort={{ colId: DEFAULT_PAGES_VIEW.sort, dir: DEFAULT_PAGES_VIEW.dir }}
        onSortChange={(next) => setSort(next ?? { colId: DEFAULT_PAGES_VIEW.sort, dir: DEFAULT_PAGES_VIEW.dir })}
        pinFirstColumn
        searchable
        searchPlaceholder="Search pages"
        onSearchChange={setSearchInput}
        empty={{ title: 'No pages visited yet', description: 'A page appears here the first time tracking records a visit to it.' }}
        toolbarRight={<ExportButton onClick={() => { void onExport() }} />}
      />
    </PageBody>
  )
}
