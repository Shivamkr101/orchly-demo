'use client'
import { ArrowPathIcon, RocketLaunchIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { BarChart, formatDate, formatDateLong } from '@/components/ui/charts'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/toast'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { MetricTiles, relDays, swapIntoSlot } from '../shared/chartWidgets'
import { useBoundedRefetch } from '../shared/bounded-refetch'

/** A row of /api/organic/bing/indexing/pages (bing_pages). */
interface BingPageRow {
  page_url: string
  is_page: boolean | null
  http_status: number | null
  last_crawled_at: string | null
  discovery_date: string | null
  document_size: number | null
  anchor_count: number | null
  last_inspected_at: string | null
}

/** One day of bing_crawl_daily: the date plus a count per crawl bucket. */
export type BingCrawlDay = { date: string } & Record<string, number | string | null>

// Per-URL Bing index/crawl list (mirrors the GSC Pages table): URL + indexed? + HTTP status + last crawl.
function BingPagesTable({ workspaceSlug }: { workspaceSlug: string }) {
  const sampleMode = useSampleMode()
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const [filter, setFilter] = useState<string | null>(null)
  React.useEffect(() => { setPage(0) }, [filter])

  const { data, isLoading } = useQuery<{ rows: BingPageRow[]; total: number }>({
    queryKey: ['bing-pages', workspaceSlug, page, pageSize, filter, sampleMode],
    queryFn: () => (sampleMode
      ? sample<{ rows: BingPageRow[]; total: number }>('organic.bingPages', page, pageSize, filter)
      : fetch(`/api/organic/bing/indexing/pages?workspace=${workspaceSlug}&limit=${pageSize}&offset=${page * pageSize}${filter ? `&filter=${filter}` : ''}`).then((r) => (r.ok ? r.json() : { rows: [], total: 0 }))),
    enabled: !!workspaceSlug,
  })
  const rows = data?.rows ?? []

  const columns = useMemo<ColumnDef<BingPageRow, unknown>[]>(() => [
    {
      id: 'page_url', accessorKey: 'page_url', header: 'URL', enableHiding: false, size: 420, minSize: 200,
      meta: { label: 'URL', info: 'A URL Bing knows about on this site, shown as a path. Pages in Bing’s index are also reachable by Copilot and ChatGPT Search.' },
      cell: ({ row }) => <a href={row.original.page_url} target="_blank" rel="noreferrer" className="block max-w-115 truncate text-foreground hover:text-interactive hover:underline">{row.original.page_url.replace(/^https?:\/\/[^/]+/, '') || row.original.page_url}</a>,
    },
    {
      id: 'is_page', accessorKey: 'is_page', header: 'Status', size: 170,
      meta: { label: 'Status', info: 'Whether the URL is in Bing’s index, or the HTTP response Bing got instead. Anything other than "In index" cannot be served in Bing or to Copilot.' },
      cell: ({ row }) => {
        const r = row.original
        const s = Number(r.http_status ?? 0)
        let label: string, color: string
        if (s >= 500) { label = `Server error (${s})`; color = 'var(--tone-red-fg)' }
        else if (s === 404) { label = 'Not found (404)'; color = 'var(--tone-red-solid)' }
        else if (s >= 400) { label = `Client error (${s})`; color = 'var(--tone-amber-solid)' }
        else if (s >= 300) { label = `Redirect (${s})`; color = 'var(--tone-purple-solid)' }
        else if (r.is_page) { label = 'In index'; color = 'var(--tone-green-solid)' }
        else { label = 'Not indexed'; color = 'var(--tone-amber-solid)' }
        return <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: color }} /><span className="text-foreground-secondary">{label}</span></span>
      },
    },
    {
      id: 'last_crawled_at', accessorKey: 'last_crawled_at', header: 'Last Crawl', size: 120,
      meta: { label: 'Last Crawl', info: 'When Bing’s crawler last fetched this URL. Bing does not recrawl everything daily, so a gap is not itself a fault.' },
      cell: ({ row }) => <span className="text-foreground-secondary">{relDays(row.original.last_crawled_at)}</span>,
    },
    {
      id: 'discovery_date', accessorKey: 'discovery_date', header: 'Discovered', size: 120,
      meta: { label: 'Discovered', info: 'When Bing first found this URL, through a link or a sitemap. A recent date on an old page means Bing only just found it.' },
      cell: ({ row }) => <span className="text-foreground-secondary">{relDays(row.original.discovery_date)}</span>,
    },
    {
      id: 'document_size', accessorKey: 'document_size', header: 'Size', size: 90,
      meta: { align: 'right', label: 'Size', info: 'Size of the HTML Bing downloaded. Very small pages are often the ones judged thin or empty.' },
      cell: ({ row }) => { const v = row.original.document_size; return <span className="text-xs text-muted-foreground">{v ? `${(v / 1024).toFixed(0)} KB` : '–'}</span> },
    },
    {
      id: 'anchor_count', accessorKey: 'anchor_count', header: 'Links', size: 90,
      meta: { align: 'right', label: 'Inbound links', info: 'How many links Bing found pointing at this URL. Zero usually means an orphan page nothing links to.' },
      cell: ({ row }) => <span className="text-xs text-muted-foreground">{row.original.anchor_count ?? '–'}</span>,
    },
    {
      id: 'last_inspected_at', accessorKey: 'last_inspected_at', header: 'Last Inspection', size: 140,
      meta: { align: 'right', label: 'Last Inspection', info: 'When we last read this URL’s state from Bing Webmaster Tools. The sync runs once a day.' },
      cell: ({ row }) => <span className="text-xs text-muted-foreground">{relDays(row.original.last_inspected_at)}</span>,
    },
  ], [])

  return (
    <DataTable
      columns={columns}
      rows={rows}
      loading={isLoading}
      getRowId={(r) => r.page_url}
      pagination="server"
      pageSize={pageSize}
      onPageSizeChange={setPageSize}
      page={page}
      total={data?.total ?? 0}
      onPageChange={setPage}
      pinFirstColumn
      empty={{ title: 'No pages inspected yet', description: 'Pages appear after the daily Bing sync runs.' }}
      toolbar={<h3 className="heading-section">Pages</h3>}
      toolbarRight={
        <>
          <SubmitToBing workspaceSlug={workspaceSlug} />
          <Select value={filter ?? 'all'} onValueChange={(v) => setFilter(v === 'all' ? null : v)}>
            <SelectTrigger size="sm" className="w-40" active={filter !== null}><SelectValue placeholder="All pages" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All pages</SelectItem>
              <SelectItem value="indexed">In index</SelectItem>
              <SelectItem value="not_indexed">Not indexed</SelectItem>
            </SelectContent>
          </Select>
        </>
      }
    />
  )
}

// Bing's "indexing" is an index count plus daily crawl outcomes by HTTP code (its own taxonomy).
// These are the daily buckets that stack in the chart; tiles pick from this pool like the GSC view.
// In-index and crawled-per-day are cumulative totals, shown as a headline above and not plotted.
const METRICS: { key: string; label: string; color: string; info: string }[] = [
  { key: 'code_2xx', label: '2xx OK', color: 'var(--tone-green-solid)', info: 'Pages Bing crawled successfully on this day. The only bucket you want rising.' },
  { key: 'code_301', label: '301', color: 'var(--tone-purple-solid)', info: 'Permanent redirects Bing hit. Normal after a migration, wasteful if internal links still point at the old URLs.' },
  { key: 'code_302', label: '302', color: 'var(--tone-magenta-solid)', info: 'Temporary redirects Bing hit. If the move is permanent, a 301 passes signals better.' },
  { key: 'code_4xx', label: '4xx', color: 'var(--tone-amber-solid)', info: 'Client errors such as 404 or 403. Each one is a crawl Bing spent on nothing.' },
  { key: 'code_5xx', label: '5xx', color: 'var(--tone-red-solid)', info: 'Server errors while Bing was crawling. Repeated 5xx makes Bing slow its crawl of the whole site.' },
  { key: 'blocked_robots', label: 'Blocked (robots)', color: 'var(--muted-foreground)', info: 'URLs your robots.txt refused. Intentional for admin paths, a leak of crawl budget if it hides real content.' },
  { key: 'dns_failures', label: 'DNS failures', color: 'var(--tone-orange-fg)', info: 'Bing could not resolve your domain. Almost always a DNS or host problem, not a content one.' },
  { key: 'crawl_errors', label: 'Crawl errors', color: 'var(--tone-red-fg)', info: 'Fetches that failed for other reasons, such as timeouts or connections dropped mid-response.' },
  { key: 'all_other_codes', label: 'Other codes', color: 'var(--tone-gray-solid)', info: 'Every remaining HTTP response Bing saw, grouped together by Bing itself.' },
]
const META = Object.fromEntries(METRICS.map((m) => [m.key, m])) as Record<string, typeof METRICS[number]>
const DEFAULT_CARDS = ['code_2xx', 'code_4xx', 'code_5xx', 'blocked_robots', 'all_other_codes']
// Only successful 2xx crawls are good when they rise; errors, blocks and redirects are better falling.
const GOOD_UP = new Set(['code_2xx'])

// Shared so the Indexing-tab header (source toggle row) and this view read one cached fetch.
export function useBingIndexing(workspaceSlug: string, enabled = true) {
  const sampleMode = useSampleMode()
  return useQuery<{ latest: BingCrawlDay | null; series: BingCrawlDay[] }>({
    queryKey: ['bing-indexing', workspaceSlug, sampleMode],
    queryFn: () => (sampleMode
      ? sample<{ latest: BingCrawlDay | null; series: BingCrawlDay[] }>('organic.bingIndexing')
      : fetch(`/api/organic/bing/indexing?workspace=${workspaceSlug}&range=30d`).then((r) => (r.ok ? r.json() : { latest: null, series: [] }))),
    enabled: enabled && !!workspaceSlug,
  })
}

// Instant-indexing control: submit URLs to Bing (up to 10k/day). Getting pages into Bing's index also
// makes them reachable by Copilot & ChatGPT Search, which Google's API cannot match.
function SubmitToBing({ workspaceSlug }: { workspaceSlug: string }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    const urls = text.split(/\s+/).map((u) => u.trim()).filter((u) => u.startsWith('http'))
    if (!urls.length) { toast.error('Add some URLs', { description: 'Paste one absolute URL per line.' }); return }
    setBusy(true)
    try {
      const res = await fetch(`/api/organic/bing/submit?workspace=${workspaceSlug}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls }) })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Submission failed')
      toast('Submitted to Bing', { description: `${j.submitted} URL${j.submitted === 1 ? '' : 's'} queued for (re)crawl.` })
      setText(''); setOpen(false)
    } catch (e) {
      toast.error('Submission failed', { description: e instanceof Error ? e.message : undefined })
    } finally { setBusy(false) }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm"><RocketLaunchIcon /> Submit URLs to Bing</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-105">
        <p className="mb-1 text-sm font-medium text-foreground">Submit URLs for instant indexing</p>
        <p className="mb-2 text-xs text-muted-foreground">One absolute URL per line (up to 10,000/day). Also feeds Copilot &amp; ChatGPT Search.</p>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="https://yoursite.com/new-page" />
        <div className="mt-2 flex items-center gap-2">
          <Button onClick={submit} disabled={busy}>{busy ? 'Submitting…' : 'Submit'}</Button>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function BingIndexingView() {
  const workspaceSlug = useParams().workspaceSlug as string
  const [cardMetrics, setCardMetrics] = useState<string[]>(DEFAULT_CARDS) // the 5 metrics shown as cards
  const [hidden, setHidden] = useState<Set<string>>(new Set())            // cards unchecked (not plotted)
  const toggle = (k: string) => setHidden((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })
  const changeCardMetric = (slot: number, key: string) => setCardMetrics((cur) => swapIntoSlot(cur, slot, key))

  const { data, isLoading } = useBingIndexing(workspaceSlug)
  /*
   * On-demand sync, mirroring the Google side. Bing's cron is 06:00 UTC, so a fresh connection
   * shows an empty page for most of a day with no way to tell broken from early.
   */
  const [running, setRunning] = useState(false)
  const [runMsg, setRunMsg] = useState<string | null>(null)
  const pollIndexing = useBoundedRefetch(['bing-indexing'])
  const runSync = async () => {
    setRunning(true)
    setRunMsg(null)
    try {
      const res = await fetch(`/api/organic/bing/run?workspace=${encodeURIComponent(workspaceSlug)}`, { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      setRunMsg(d?.message ?? (res.ok ? 'Sync started.' : 'Could not start the sync.'))
      if (res.ok) pollIndexing()
    } catch {
      setRunMsg('Could not start the sync.')
    } finally {
      setRunning(false)
    }
  }
  const latest = data?.latest
  const series = data?.series ?? []
  const priorPoint = series.length > 7 ? series[series.length - 8] : series[0] // ~7 days ago, for % change
  const barMetrics = cardMetrics.filter((k) => !hidden.has(k)) // checked cards → stacked bars

  return (
    <div className="flex flex-col gap-section">
      <Card className="overflow-hidden">
        {/* Bing labels its crawl buckets by HTTP code; each tile's hint says what the code means. */}
        <MetricTiles
          slots={cardMetrics}
          options={METRICS.map((m) => ({ ...m, count: Number(latest?.[m.key] ?? 0) }))}
          hidden={hidden}
          loading={isLoading}
          onToggle={toggle}
          onPick={changeCardMetric}
          value={(k) => Number(latest?.[k] ?? 0)}
          previous={(k) => Number(priorPoint?.[k] ?? 0)}
          lowerIsBetter={(k) => !GOOD_UP.has(k)}
        />

        <div className="p-card">
          {isLoading ? <Skeleton className="h-70 w-full" /> : series.length === 0 ? (
            <EmptyState
              variant="section"
              art="chart"
              className="h-70"
              title={runMsg ?? 'No Bing data yet. Bing is checked once a day, or you can run it now.'}
              action={
                <Button variant="secondary" onClick={runSync} loading={running}>
                  {!running && <ArrowPathIcon />}
                  Check pages now
                </Button>
              }
            />
          ) : (
            <BarChart
              data={series}
              series={barMetrics.map((k) => ({ key: k, label: META[k].label, color: META[k].color }))}
              stacked
              yFormat="integer"
              xFormat={(d) => formatDate(d)}
              tooltipLabel={(d) => formatDateLong(d)}
              className="h-70"
              label="Pages by state per day"
            />
          )}
        </div>
      </Card>

      <BingPagesTable workspaceSlug={workspaceSlug} />
    </div>
  )
}
