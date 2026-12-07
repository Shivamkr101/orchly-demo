'use client'
import { EyeIcon, ArrowPathIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'

import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

import { SegmentedControl } from '@/components/ui/segmented'
import { BarChart, ChartLegend, formatDate, formatDateLong } from '@/components/ui/charts'
import { useSampleMode } from '@/lib/edition/sample'
import { DataTable, ExportButton, exportToCsv } from '@/components/ui/data-table'
import type { TableColumn } from '@/components/ui/data-table/types'
import { DEFAULT_INDEXING_VIEW, gscIndexingQuery, gscIndexingPagesQuery, indexingTotal, type PageRow, type SectionRow, type SortDir } from './indexingQueries'
import { tableState, useResettablePage } from '../shared/queries'
import { useBoundedRefetch } from '../shared/bounded-refetch'
import { MetricTiles, relDays, swapIntoSlot } from '../shared/chartWidgets'
import { useOrganicStatus } from './useGscData'
import { EmptyState } from '@/components/ui/empty-state'
import { toast } from '@/components/ui/toast'
import { InspectionDetailSheet, metaFor, MAX_CARDS, isIndexedState, canonMismatch, RichResults, StateDot } from './InspectionDetails'

const SORTABLE_PAGES = new Set(['impressions', 'page_url', 'coverage_state', 'last_crawled_at', 'last_inspected_at'])

export function OrganicIndexingView() {
  const workspaceSlug = useParams().workspaceSlug as string
  const sampleMode = useSampleMode()
  const qc = useQueryClient()
  const [range, setRange] = useState(DEFAULT_INDEXING_VIEW.range)
  /*
   * On-demand inspection. The scheduler only runs at 05:00 UTC, so a new connection sits on an
   * empty Indexing tab for up to a day with no way to tell "broken" from "not yet".
   */
  const [running, setRunning] = useState(false)
  const [runMsg, setRunMsg] = useState<string | null>(null)
  const pollIndexing = useBoundedRefetch(['gsc-indexing'])
  const runInspection = async () => {
    setRunning(true)
    setRunMsg(null)
    try {
      const res = await fetch(`/api/organic/indexing/run?workspace=${encodeURIComponent(workspaceSlug)}`, { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      setRunMsg(d?.message ?? (res.ok ? 'Inspection started.' : 'Could not start the inspection.'))
      // Each batch of the run writes a snapshot, so the chart fills in steps over a few minutes.
      if (res.ok) pollIndexing()
    } catch {
      setRunMsg('Could not start the inspection.')
    } finally {
      setRunning(false)
    }
  }
  const [cardMetrics, setCardMetrics] = useState<string[]>([]) // the (≤5) coverage states shown as cards + chart series
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(new Set()) // card metrics unchecked (not plotted)
  const toggleSeries = (k: string) => setHiddenSeries((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })
  const [statusFilter, setStatusFilter] = useState<string | null>(null)
  const [sort, setSort] = useState<{ col: string; dir: SortDir }>(DEFAULT_INDEXING_VIEW.sort)
  const [inspecting, setInspecting] = useState<string | null>(null)
  const [pageSize, setPageSize] = useState(DEFAULT_INDEXING_VIEW.pageSize)
  const [detail, setDetail] = useState<PageRow | null>(null) // URL open in the inspection-details drawer
  const [viewMode, setViewMode] = useState<'pages' | 'sections'>('pages')

  const [page, setPage] = useResettablePage(JSON.stringify([statusFilter, sort, range]))

  // Same connection gate as the organic dashboard: don't fire (and retry) the
  // indexing endpoints when GSC isn't connected; show the Connect state instantly.
  const { data: connStatus, isLoading: statusLoading } = useOrganicStatus(workspaceSlug)
  const gscReady = sampleMode || !!connStatus?.gsc

  const { data: idx, isLoading: idxLoading } = useQuery({
    ...gscIndexingQuery(workspaceSlug, range, sampleMode),
    enabled: !!workspaceSlug && gscReady,
    placeholderData: keepPreviousData,
  })
  const pagesQuery = useQuery({
    ...gscIndexingPagesQuery(workspaceSlug, { statusFilter, sort, page, pageSize, range }, sampleMode),
    enabled: !!workspaceSlug && gscReady,
    // A page turn or a new filter keeps the current rows up, dimmed, until the next ones land.
    placeholderData: keepPreviousData,
  })
  const pagesData = pagesQuery.data
  const { loading: pagesLoading, refreshing: pagesRefreshing } = tableState(pagesQuery)

  const summaryByState = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of idx?.summary ?? []) m.set(s.coverage_state, s.count)
    return m
  }, [idx])

  // Every coverage state present in the data (highest count first): the pool the tiles pick from.
  const available = useMemo(
    () => [...(idx?.summary ?? [])].sort((a, b) => b.count - a.count)
      .map((r, i) => ({ key: r.coverage_state, count: r.count, ...metaFor(r.coverage_state, i) })),
    [idx],
  )

  // Default the (≤5) card slots to the highest-count states once data lands; keep the user's picks after.
  React.useEffect(() => {
    if (available.length && cardMetrics.length === 0) setCardMetrics(available.slice(0, MAX_CARDS).map((a) => a.key))
  }, [available]) // eslint-disable-line react-hooks/exhaustive-deps

  const colorOf = React.useCallback((s: string) => available.find((a) => a.key === s)?.color ?? metaFor(s).color, [available])

  // Per-state change over the last 7 days (latest snapshot vs the closest one ≥7 days earlier), from
  // the time-series we already fetch, for the change chip on each tile.
  const deltaByState = useMemo(() => {
    const ts = idx?.timeseries ?? []
    if (!ts.length) return new Map<string, number>()
    const dates = [...new Set(ts.map((r) => r.date))].sort()
    const latest = dates[dates.length - 1]
    const cutoff = new Date(latest).getTime() - 7 * 86400000
    const pastDate = [...dates].reverse().find((d) => new Date(d).getTime() <= cutoff) ?? dates[0]
    const byState = new Map<string, Map<string, number>>()
    for (const r of ts) {
      if (!byState.has(r.coverage_state)) byState.set(r.coverage_state, new Map())
      byState.get(r.coverage_state)!.set(r.date, r.count)
    }
    const out = new Map<string, number>()
    for (const [state, m] of byState) {
      const past = m.get(pastDate)
      if (past == null) continue
      out.set(state, (m.get(latest) ?? summaryByState.get(state) ?? 0) - past)
    }
    return out
  }, [idx, summaryByState])

  // Pivot time-series → one row per date with a column per selected card metric.
  const { chartData, chartStates } = useMemo(() => {
    const ts = idx?.timeseries ?? []
    const plotted = cardMetrics.filter((k) => !hiddenSeries.has(k)) // only checked cards are plotted
    const keep = new Set(plotted)
    const states = plotted.map((k) => ({ key: k, label: metaFor(k).label, color: available.find((a) => a.key === k)?.color ?? metaFor(k).color }))
    const byDate = new Map<string, { date: string } & Record<string, number | string>>()
    for (const r of ts) {
      if (!keep.has(r.coverage_state)) continue
      const row = byDate.get(r.date) ?? { date: r.date }
      row[r.coverage_state] = Number(row[r.coverage_state] ?? 0) + r.count
      byDate.set(r.date, row)
    }
    return { chartData: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), chartStates: states }
  }, [idx, cardMetrics, available, hiddenSeries])

  const changeCardMetric = (slot: number, key: string) => setCardMetrics((cur) => swapIntoSlot(cur, slot, key))

  const inspectNow = async (url: string) => {
    if (sampleMode) return
    setInspecting(url)
    try {
      const res = await fetch(`/api/organic/gsc/inspect?workspace=${workspaceSlug}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => null)
        toast.error('Inspection failed', { description: d?.error })
      }
      await qc.invalidateQueries({ queryKey: ['gsc-indexing-pages'] })
      await qc.invalidateQueries({ queryKey: ['gsc-indexing'] })
    } finally { setInspecting(null) }
  }

  // Part of the indexing read: the Sections view costs no request of its own.
  const sections: SectionRow[] = idx?.sections ?? []
  const sectionsLoading = idxLoading

  const rows = pagesData?.rows ?? []
  const total = indexingTotal(idx?.summary, statusFilter, page, pageSize, pagesData)

  const viewToggle = (
    <div className="flex items-center gap-3">
      <h3 className="heading-section">Pages</h3>
      <SegmentedControl
        size="sm"
        value={viewMode}
        onChange={setViewMode}
        options={[
          { value: 'pages', label: 'Pages' },
          { value: 'sections', label: 'Sections' },
        ]}
      />
    </div>
  )

  const onExport = () => exportToCsv('gsc-indexing-pages', [
    { key: 'page_url', label: 'URL' }, { key: 'coverage_state', label: 'Status' }, { key: 'verdict', label: 'Verdict' },
    { key: 'last_crawled_at', label: 'Last Crawl' }, { key: 'last_inspected_at', label: 'Last Inspection' },
    { key: 'rich_results', label: 'Rich Results' },
  ], rows.map((r) => ({ ...r, rich_results: (r.rich_result_types ?? []).join(' | ') })))

  const pageColumns = useMemo<TableColumn<PageRow>[]>(() => [
    {
      id: 'page_url', accessorKey: 'page_url', header: 'URL', enableHiding: false, size: 360, minSize: 200,
      meta: { label: 'URL', info: 'A page we asked Google about, shown as a path. The list comes from your sitemaps, so a URL missing here is a URL missing from them.' },
      cell: ({ row }) => <a href={row.original.page_url} target="_blank" rel="noreferrer" className="block max-w-110 truncate text-foreground hover:text-interactive hover:underline">{row.original.page_url.replace(/^https?:\/\/[^/]+/, '') || row.original.page_url}</a>,
    },
    {
      id: 'impressions', accessorKey: 'impressions', header: 'Impressions', size: 130,
      sortDescFirst: true,
      meta: { align: 'right', label: 'Impressions', info: 'Times the page showed in Google search over the period the chart shows. Fix coverage on the pages people actually see first.' },
      cell: ({ row }) => {
        const v = row.original.impressions
        return <span className={v ? 'font-medium tabular-nums text-foreground' : 'tabular-nums text-muted-foreground'}>{v == null ? '–' : v.toLocaleString()}</span>
      },
    },
    {
      id: 'coverage_state', accessorKey: 'coverage_state', header: 'Status', size: 240,
      meta: { label: 'Status', info: 'The coverage state Google reported for this page, in Google’s own wording. "Canonical ≠" means Google picked a different canonical than the page declares, a common reason a page is not indexed.' },
      cell: ({ row }) => (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <StateDot color={colorOf(row.original.coverage_state ?? '')}>
            <span className="truncate text-foreground-secondary">{row.original.coverage_state ?? '–'}</span>
          </StateDot>
          {canonMismatch(row.original) && <Badge tone="amber" size="sm">Canonical ≠</Badge>}
        </span>
      ),
    },
    {
      id: 'last_crawled_at', accessorKey: 'last_crawled_at', header: 'Last Crawl', size: 130,
      meta: { label: 'Last Crawl', info: 'When Googlebot last fetched this page. A long gap on an important page usually means weak internal linking or crawl budget spent elsewhere.' },
      cell: ({ row }) => <span className="text-foreground-secondary">{relDays(row.original.last_crawled_at)}</span>,
    },
    {
      id: 'rich_results', header: 'Rich Results', enableSorting: false, size: 180,
      meta: { label: 'Rich Results', info: 'Structured-data types Google recognised on the page, such as FAQ or Product. Green means the markup passed validation.' },
      cell: ({ row }) => {
        const types = row.original.rich_result_types ?? []
        if (!types.length) return <span className="text-muted-foreground">–</span>
        return <RichResults types={types} pass={row.original.rich_results_verdict === 'PASS'} />
      },
    },
    {
      id: 'last_inspected_at', accessorKey: 'last_inspected_at', header: 'Last Inspection', size: 210,
      meta: { align: 'right', label: 'Last Inspection', info: 'When we last asked Google’s URL Inspection API about this page. Runs once a day within your quota, or on demand with the refresh button.' },
      cell: ({ row }) => (
        /* Real tooltips, not `title`: each action costs something, so say what it does before the click. */
        <div className="flex items-center justify-end gap-1.5">
            <span className="text-xs text-muted-foreground">{relDays(row.original.last_inspected_at)}</span>

            {!isIndexedState(row.original.coverage_state ?? '') && row.original.inspection_result_link && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button asChild variant="secondary" size="xs">
                    <a href={row.original.inspection_result_link} target="_blank" rel="noreferrer">Request</a>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Ask Google to index this page. Opens URL Inspection in Search Console, where you press Request
                  Indexing. We cannot do it for you: Google only accepts that request from a signed-in owner.
                </TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Inspection details" onClick={() => setDetail(row.original)}>
                  <EyeIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                What Google reported for this page: coverage state, crawl date, canonical, and any rich results.
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Re-check with Google"
                  loading={inspecting === row.original.page_url}
                  onClick={() => inspectNow(row.original.page_url)}
                >
                  {inspecting !== row.original.page_url && <ArrowPathIcon />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Re-check this page with Google now, rather than waiting for the daily run. Uses one of your daily
                inspection quota.
              </TooltipContent>
            </Tooltip>
          </div>
      ),
    },
  ], [inspecting, colorOf]) // eslint-disable-line react-hooks/exhaustive-deps

  // Connection gate: skeleton while checking, Connect empty state when GSC is not set up.
  if (!sampleMode && statusLoading) {
    return (
      <div className="flex flex-col gap-section">
        <Skeleton className="h-40" />
        <Skeleton className="h-72" />
      </div>
    )
  }
  if (!sampleMode && !connStatus?.gsc) {
    return (
      <div>
        <EmptyState
          variant="blocked"
          logos={['/provider-logos/google-search-console-icon.webp']}
          title="Connect Google Search Console"
          description="See which of your pages are indexed by Google once Search Console is connected."
          docs={['connectGsc', 'indexing']}
          action={
            <Button asChild>
              <a href={`/${workspaceSlug}/settings/integrations`}>Connect</a>
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-section">
      {/* Coverage metric tiles (each toggles its chart series) over a stacked bar chart */}
      <Card className="overflow-hidden">
        {/* GSC has more coverage states than fit as tiles, so any state can go in any slot. */}
        <MetricTiles
          slots={cardMetrics}
          options={available}
          hidden={hiddenSeries}
          loading={idxLoading}
          onToggle={toggleSeries}
          onPick={changeCardMetric}
          value={(k) => summaryByState.get(k) ?? 0}
          previous={(k) => { const d = deltaByState.get(k); return d == null ? undefined : (summaryByState.get(k) ?? 0) - d }}
          lowerIsBetter={(k) => !isIndexedState(k)}
        />

        <div className="flex items-center justify-end gap-2 px-5 py-4">
          {/* Only once there is something to re-check; while empty the button lives in the empty state. */}
          {chartData.length > 0 && runMsg && <span className="mr-auto text-xs text-muted-foreground">{runMsg}</span>}
          {chartData.length > 0 && (
            <Button variant="secondary" onClick={runInspection} loading={running}>
              {!running && <ArrowPathIcon />}
              Check pages now
            </Button>
          )}
          <Select value={range} onValueChange={setRange}>
            <SelectTrigger className="w-30"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="30d">30 Days</SelectItem><SelectItem value="90d">90 Days</SelectItem></SelectContent>
          </Select>
        </div>

        <CardContent>
          {idxLoading ? <Skeleton className="h-70 w-full" /> : chartData.length === 0 ? (
            <EmptyState
              variant="section"
              art="chart"
              className="h-70"
              // Once a run is under way the chart says so; "no snapshots yet" read as a failure.
              title={runMsg ? 'Checking your pages with Google' : 'No pages checked yet'}
              action={
                <Button variant="secondary" onClick={runInspection} loading={running}>
                  {!running && <ArrowPathIcon />}
                  Check pages now
                </Button>
              }
            />
          ) : (
            <BarChart
              data={chartData}
              series={chartStates}
              stacked
              yFormat="integer"
              xFormat={(d) => formatDate(d)}
              tooltipLabel={(d) => formatDateLong(d)}
              className="h-70"
              label="Pages by state per day"
            />
          )}
          <ChartLegend items={chartStates.map((s) => ({ key: s.key, label: s.label, color: s.color }))} className="mt-3" />
        </CardContent>
      </Card>

      {/* PAGES table / SECTIONS rollup */}
      {viewMode === 'pages' ? (
        <DataTable<PageRow>
          columns={pageColumns}
          rows={rows}
          loading={pagesLoading}
          refreshing={pagesRefreshing}
          getRowId={(r) => r.page_url}
          pagination="server"
          pageSize={pageSize}
          onPageSizeChange={setPageSize}
          page={page}
          total={total}
          onPageChange={setPage}
          onSortChange={(s) => { if (!s) setSort({ col: 'last_inspected_at', dir: 'desc' }); else if (SORTABLE_PAGES.has(s.colId)) setSort({ col: s.colId, dir: s.dir }) }}
          initialSort={{ colId: sort.col, dir: sort.dir }}
          pinFirstColumn
          empty={{
            title: 'No pages inspected yet',
            description: 'Google is asked about your pages once a day.',
            /* The status dropdown sits in the toolbar above, so the table cannot see it. */
            filtered: statusFilter !== null,
            onClear: () => setStatusFilter(null),
          }}
          toolbar={viewToggle}
          toolbarRight={
            <>
              <Select value={statusFilter ?? 'all'} onValueChange={(v) => setStatusFilter(v === 'all' ? null : v)}>
                <SelectTrigger size="sm" className="w-50" active={statusFilter !== null}><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {available.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <ExportButton onClick={onExport} />
            </>
          }
        />
      ) : (
        <Card>
          <CardHeader>{viewToggle}</CardHeader>
          <CardContent>
            {sectionsLoading ? (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full" />)}</div>
            ) : sections.length === 0 ? (
              <EmptyState variant="section" art="layers" className="h-85" title="No pages inspected yet" />
            ) : (
              /* One card per section: a stacked bar with each band's share written in, then a legend. */
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {sections.map((s) => {
                  const entries = Object.entries(s.states).sort((a, b) => b[1] - a[1])
                  const pct = (n: number) => Math.round((n / s.total) * 100)
                  const healthy = pct(s.indexed)
                  return (
                    <Card key={s.section}>
                      <CardHeader
                        actions={
                          <span className="text-xs text-muted-foreground">
                            {s.total} page{s.total !== 1 ? 's' : ''}
                            <span className="ml-2 font-medium text-foreground">{healthy}% indexed</span>
                          </span>
                        }
                      >
                        <CardTitle className="truncate">{s.section}</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="flex h-8 w-full overflow-hidden rounded-lg bg-selected">
                          {entries.map(([st, n]) => {
                            const w = pct(n)
                            return (
                              <Tooltip key={st}>
                                <TooltipTrigger asChild>
                                  <div
                                    className="flex cursor-default items-center justify-center text-xs font-medium text-primary-foreground transition-all"
                                    style={{ width: `${w}%`, background: colorOf(st) }}
                                  >
                                    {/* Only label a band wide enough to hold the text; the tooltip covers the rest. */}
                                    {w > 8 && `${w}%`}
                                  </div>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <span className="font-medium">{st}</span>
                                  <span className="ml-1.5">
                                    {n} of {s.total} page{s.total !== 1 ? 's' : ''} ({w}%)
                                  </span>
                                </TooltipContent>
                              </Tooltip>
                            )
                          })}
                        </div>

                        <div className="mt-3 space-y-1.5">
                          {entries.map(([st, n]) => (
                            <div key={st} className="flex items-center justify-between text-xs">
                              <StateDot color={colorOf(st)}>
                                <span className="truncate text-foreground-secondary">{st}</span>
                              </StateDot>
                              <span className="shrink-0 font-medium text-foreground">
                                {n} <span className="font-normal text-muted-foreground">({pct(n)}%)</span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <InspectionDetailSheet detail={detail} onClose={() => setDetail(null)} colorOf={colorOf} />
    </div>
  )
}
