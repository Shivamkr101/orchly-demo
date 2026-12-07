'use client'

/**
 * Pages: every page with its Search Console, GA4 and AI search numbers and their changes. The view
 * (range, filters, sort, page, search, open drawer) lives in React state mirrored into the URL with
 * history.replaceState, so a filtered view is a link and changing it never waits on a router round
 * trip. The next page and a hovered row's drawer are fetched ahead.
 */
import * as React from 'react'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DateRange } from 'react-day-picker'
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline'
import { DataTable, NameCell, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Delta } from '@/components/ui/delta'
import { Button } from '@/components/ui/button'
import { PageBody, PageHeader } from '@/components/ui/page'
import { logoGroupHeader, SOURCE_LOGO } from '@/components/organic/shared/tableCells'
import {
  QUICK_FILTERS, allMetrics, allSources, decodeFilters, encodeFilters, sourceLabel, splitField,
  type Filter, type MetricDef, type PagesResponse, type PageRow, type Source, type SourceFlags,
} from '@/lib/pages/fields'
import { PagesChips, PagesFilterBar, QuickFilterPills } from './PagesFilters'
import { pageDetailQuery, pagesFoldersQuery, pagesQuery } from './queries'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { reportViewTiming } from '@/lib/perf/view-timing'

// The drawer's code (charts, tabs, what paid features add) loads on first open, or on hover of a row.
const loadDrawer = () => import('./PageDrawer')
const PageDrawer = dynamic(() => loadDrawer().then((m) => m.PageDrawer))
/** How long a pointer rests on a row before its drawer is fetched: intent, not a pass-over. */
const HOVER_INTENT_MS = 120

const ORCHLY_LOGO = '/Orchly-icon.svg'
/** Search Console and GA4 carry Google's logos; Orchly's own sources, and any a feature adds, carry Orchly's. */
const GROUP_LOGO: Partial<Record<Source, string>> = { gsc: SOURCE_LOGO.gsc, ga4: SOURCE_LOGO.ga4 }
const PAGE_SIZE = 50
/** Assumed until the first answer says which sources are connected. One object, so the columns stay put. */
const allSourcesOn = (): SourceFlags => ({ gsc: true, ga4: true, ai: true, ...Object.fromEntries(allSources().map((s) => [s.id, true])) })

// formatting

const compact = (n: number) =>
  Math.abs(n) >= 100_000 ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString('en-US', { maximumFractionDigits: 0 })

function formatValue(m: MetricDef, v: number): string {
  switch (m.format) {
    case 'percent': return `${v.toFixed(1)}%`
    case 'position': return v.toFixed(1)
    case 'decimal': return Number.isInteger(v) ? compact(v) : v.toLocaleString('en-US', { maximumFractionDigits: 1 })
    case 'currency': return v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 2 })
    default: return compact(v)
  }
}

function MetricCell({ m, row }: { m: MetricDef; row: PageRow }) {
  const v = row.values[m.key]
  const prev = row.values[`${m.key}_prev`]
  const trend = row.values[`${m.key}_trend`]
  const empty = v == null || (v === 0 && !prev)
  return (
    <span className="inline-flex items-baseline justify-end gap-1.5 tabular-nums" title={prev != null ? `Previous period: ${formatValue(m, prev)}` : undefined}>
      {empty ? <span className="text-muted-foreground">–</span> : formatValue(m, v)}
      {m.rate
        ? <Delta value={trend} decimals={1} suffix={m.format === 'position' ? '' : 'pp'} lowerIsBetter={m.lowerIsBetter} />
        : <Delta value={trend} decimals={0} suffix="%" />}
    </span>
  )
}

// URL state

interface View {
  /** URL search, from the table's search box. */
  q: string
  range: string
  from: string | null
  to: string | null
  filters: Filter[]
  sort: string
  order: 'asc' | 'desc'
  page: number
}

function readView(sp: URLSearchParams): View {
  const sort = sp.get('sort')
  return {
    q: sp.get('q') ?? '',
    range: sp.get('from') && sp.get('to') ? 'custom' : sp.get('range') ?? '30d',
    from: sp.get('from'),
    to: sp.get('to'),
    filters: decodeFilters(sp.get('filters')),
    sort: sort && (sort === 'path' || splitField(sort)) ? sort : 'impressions',
    order: sp.get('order') === 'asc' ? 'asc' : 'desc',
    page: Math.max(0, parseInt(sp.get('page') ?? '0', 10) || 0),
  }
}

/** The view (and open drawer) as the page's query string; defaults are left out. */
function viewSearch(view: View, open: string | null): string {
  const q = new URLSearchParams()
  if (view.from && view.to && view.range === 'custom') { q.set('from', view.from); q.set('to', view.to) }
  else if (view.range !== '30d') q.set('range', view.range)
  if (view.q) q.set('q', view.q)
  if (view.filters.length) q.set('filters', encodeFilters(view.filters))
  if (view.sort !== 'impressions') q.set('sort', view.sort)
  if (view.order !== 'desc') q.set('order', view.order)
  if (view.page) q.set('page', String(view.page))
  if (open) q.set('open', open)
  return q.size ? `?${q}` : ''
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// the view

export function PagesView() {
  const slug = useParams().workspaceSlug as string
  const pathname = usePathname()
  const sp = useSearchParams()
  const qc = useQueryClient()
  const sampleMode = useSampleMode()
  const [view, setViewState] = React.useState<View>(() => readView(new URLSearchParams(sp.toString())))
  // The open page, so a page can be linked to straight into its drawer.
  const [openPath, setOpenPath] = React.useState<string | null>(() => sp.get('open'))
  const [filterOpen, setFilterOpen] = React.useState(false)
  const [foldersWanted, setFoldersWanted] = React.useState(false)

  /*
   * State first, URL second: every change renders at once, then the address bar follows with
   * replaceState (no navigation, no server round trip). A link followed to this same page (another
   * ?open=, a new search) arrives as a URL we did not write, and resets the state from it.
   */
  const written = React.useRef<string | null>(null)
  React.useEffect(() => {
    const next = viewSearch(view, openPath)
    if (next === window.location.search) { written.current = next.replace(/^\?/, ''); return }
    written.current = next.replace(/^\?/, '')
    window.history.replaceState(window.history.state, '', `${pathname}${next}`)
  }, [view, openPath, pathname])
  const current = sp.toString()
  React.useEffect(() => {
    if (written.current === null || current === written.current) return
    const url = new URLSearchParams(current)
    written.current = current
    setViewState(readView(url))
    setOpenPath(url.get('open'))
  }, [current])

  const setView = React.useCallback((patch: Partial<View>) => setViewState((v) => ({ ...v, page: 0, ...patch })), [])
  // Stable for the life of the view, so the columns (and every cell) do not rebuild when it opens.
  const setDrawer = React.useCallback((path: string | null) => setOpenPath(path), [])
  // The drawer mounts on first open and then stays, so it can animate closed.
  const [drawerMounted, setDrawerMounted] = React.useState(openPath !== null)
  if (openPath !== null && !drawerMounted) setDrawerMounted(true)

  const periodQuery = view.from && view.to ? `date_from=${view.from}&date_to=${view.to}` : `range=${view.range}`
  const queryFor = (page: number) => `workspace=${encodeURIComponent(slug)}${view.q ? `&q=${encodeURIComponent(view.q)}` : ''}&${periodQuery}&sort=${view.sort}&order=${view.order}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}${view.filters.length ? `&filters=${encodeURIComponent(encodeFilters(view.filters))}` : ''}`
  const apiQuery = queryFor(view.page)

  const { data, isFetching, isPlaceholderData, error, dataUpdatedAt } = useQuery({
    ...pagesQuery(apiQuery, sampleMode),
    placeholderData: keepPreviousData,
  })

  // The next page is one click away: fetch it once this one is on screen.
  const total = data?.total ?? 0
  const nextQuery = (view.page + 1) * PAGE_SIZE < total && !isPlaceholderData ? queryFor(view.page + 1) : null
  React.useEffect(() => {
    if (nextQuery) void qc.prefetchQuery(pagesQuery(nextQuery, sampleMode))
  }, [nextQuery, sampleMode, qc])

  // Click-to-rows for Page 360, once per page load.
  const mountedAt = React.useRef({ at: performance.now(), had: data ? dataUpdatedAt : null as number | null })
  React.useEffect(() => {
    if (!data || isPlaceholderData) return
    const had = mountedAt.current.had
    reportViewTiming({ view: 'page-360', source: had == null ? 'network' : had < performance.timeOrigin ? 'persisted' : 'memory', ms: performance.now() - mountedAt.current.at })
  }, [data, isPlaceholderData])

  // The search box fires on every keystroke; the view (and the API) only hear about it after a pause.
  const searchTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const onSearch = React.useCallback((text: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => setViewState((v) => (text.trim() === v.q ? v : { ...v, page: 0, q: text.trim() })), 300)
  }, [])

  // Folder options load when the builder first needs them, per period, and stay cached.
  const { data: folders } = useQuery({ ...pagesFoldersQuery(slug, periodQuery, sampleMode), enabled: foldersWanted })
  const loadFolders = React.useCallback(() => setFoldersWanted(true), [])

  /*
   * A pointer that rests on a row starts that page's drawer (its code and its data), so the click
   * opens onto numbers. Delegated from the table: the path cell carries the page's path.
   */
  const hoverTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const hovered = React.useRef<string | null>(null)
  const onRowHover = React.useCallback((e: React.MouseEvent) => {
    const path = (e.target as HTMLElement).closest('tr')?.querySelector<HTMLElement>('[data-page-path]')?.dataset.pagePath ?? null
    if (path === hovered.current) return
    hovered.current = path
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    if (!path) return
    hoverTimer.current = setTimeout(() => {
      void loadDrawer()
      void qc.prefetchQuery(pageDetailQuery(slug, path, periodQuery, sampleMode))
    }, HOVER_INTENT_MS)
  }, [qc, slug, periodQuery, sampleMode])
  const onTableLeave = React.useCallback(() => {
    hovered.current = null
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
  }, [])

  // By value: every response carries a new sources object, and the columns must not rebuild per page.
  const sourcesKey = JSON.stringify(data?.sources ?? allSourcesOn())
  const sources: SourceFlags = React.useMemo(() => JSON.parse(sourcesKey), [sourcesKey])
  const host = data?.host ?? null

  const columns = React.useMemo<ColumnDef<PageRow, unknown>[]>(() => {
    const integrations = `/${slug}/settings/integrations`
    const group = (source: Source): ColumnDef<PageRow, unknown> => ({
      id: `group-${source}`,
      header: () => (
        <span className="inline-flex items-center gap-2">
          {logoGroupHeader(sourceLabel(source), GROUP_LOGO[source] ?? ORCHLY_LOGO)()}
          {!sources[source] && (
            <Button asChild variant="link" size="xs"><Link href={integrations}>Connect</Link></Button>
          )}
        </span>
      ),
      meta: { align: 'center', label: sourceLabel(source) },
      // Not connected: one quiet column saying so, not a row of dashes that read like zeros.
      columns: !sources[source] ? [{
        id: `${source}_off`,
        header: 'Not connected',
        size: 150,
        enableSorting: false,
        enableHiding: false,
        meta: { align: 'right', label: `${sourceLabel(source)} (not connected)` },
        cell: () => <span className="text-muted-foreground">–</span>,
      }] : allMetrics().filter((m) => m.source === source).map((m) => ({
        id: m.key,
        accessorFn: (r: PageRow) => r.values[m.key],
        header: m.short ?? m.label,
        size: m.format === 'position' || m.format === 'percent' ? 132 : 156,
        sortDescFirst: !m.lowerIsBetter,
        meta: { align: 'right', label: m.label, info: m.help },
        cell: ({ row }) => <MetricCell m={m} row={row.original} />,
      })),
    })

    return [
      {
        id: 'path',
        accessorFn: (r) => r.path,
        header: 'Page',
        size: 380,
        minSize: 220,
        enableHiding: false,
        meta: { label: 'Page' },
        cell: ({ row }) => (
          <span className="contents" data-page-path={row.original.path}>
          <NameCell
            label={row.original.path}
            href={host ? `https://${host}${row.original.path}` : undefined}
            title={row.original.path}
            onExpand={() => setDrawer(row.original.path)}
            openLabel="Open the page"
            expandLabel="Open Page 360"
          />
          </span>
        ),
      },
      ...allSources().map((s) => group(s.id)),
    ]
  }, [slug, sources, host, setDrawer])

  const hidden = React.useMemo(() => Object.fromEntries(allMetrics().filter((m) => !m.column).map((m) => [m.key, false])), [])

  const pickQuick = (id: string) => {
    const q = QUICK_FILTERS.find((x) => x.id === id)
    if (!q) return
    // Added, not swapped in: a quick filter's field replaces the same field, everything else stays.
    const fields = new Set(q.filters.map((f) => f.field))
    setView({ filters: [...view.filters.filter((f) => !fields.has(f.field)), ...q.filters], ...(q.sort ? { sort: q.sort.field, order: q.sort.order } : {}) })
  }

  const onDate = (val: string, r?: DateRange) => {
    if (/^\d+d$/.test(val)) setView({ range: val, from: null, to: null })
    else if (r?.from && r?.to) setView({ range: 'custom', from: iso(r.from), to: iso(r.to) })
  }

  const exportCsv = async () => {
    const exportQuery = apiQuery.replace(/limit=\d+&offset=\d+/, 'limit=500&offset=0')
    let body: PagesResponse
    if (sampleMode) body = await sample<PagesResponse>('pages.table', exportQuery)
    else {
      const res = await fetch(`/api/pages?${exportQuery}`)
      if (!res.ok) return
      body = (await res.json()) as PagesResponse
    }
    const cols = [
      { key: 'path', label: 'Page' },
      { key: 'folder', label: 'Folder' },
      ...allMetrics().flatMap((m) => [
        { key: m.key, label: m.label },
        { key: `${m.key}_prev`, label: `${m.label} previous` },
        { key: `${m.key}_trend`, label: `${m.label} change` },
      ]),
    ]
    exportToCsv(`pages-${iso(new Date())}`, cols, body.rows.map((r) => ({ path: r.path, folder: r.folder, ...r.values })))
  }

  const filtered = view.filters.length > 0
  // The connected sources decide the column set; until the first answer says which they are, the table
  // is a loading shell. It mounts for real once, so sorting and hidden columns are never thrown away.
  const sourcesKnown = !!data || !!error

  return (
    <PageBody>
      <PageHeader
        title="Page 360"
        description={`Search, traffic and AI answers for every page${host ? ` on ${host}` : ''}.`}
      />

      {error ? (
        <p className="tone-red text-sm text-tone-fg">{(error as Error).message}</p>
      ) : (
        <div className="contents" onMouseOver={onRowHover} onMouseLeave={onTableLeave}>
        <DataTable<PageRow>
          // One remount at most, from the loading shell to the real columns: the table keeps its first
          // column order, so an unconnected source's single column would otherwise land at the far right.
          key={sourcesKnown ? 'ready' : 'boot'}
          columns={columns}
          rows={data?.rows ?? []}
          loading={!data && isFetching}
          refreshing={isPlaceholderData}
          getRowId={(r) => r.path}
          pagination="server"
          pageSize={PAGE_SIZE}
          page={view.page}
          total={total}
          onPageChange={(page) => setView({ page })}
          // The header arrow only for a column's own value; a sort on a change or previous value is shown in the Sort control.
          initialSort={splitField(view.sort)?.mode === 'value' ? { colId: view.sort, dir: view.order } : undefined}
          onSortChange={(s) => setView(s ? { sort: s.colId, order: s.dir } : { sort: 'impressions', order: 'desc' })}
          initialColumnVisibility={hidden}
          pinFirstColumn
          stickyHeader
          onRowClick={(r) => setDrawer(r.path)}
          searchable
          searchPlaceholder="Search pages"
          // A ?q= link arrives with its search already in the box.
          initialSearch={view.q}
          onSearchChange={onSearch}
          subToolbar={
            <div className="flex flex-col gap-2">
              <QuickFilterPills onPick={pickQuick} active={view.filters} />
              {view.filters.length > 0 && <PagesChips filters={view.filters} onChange={(filters) => setView({ filters })} onEdit={() => setFilterOpen(true)} />}
            </div>
          }
          toolbarRight={
            <>
              <PagesFilterBar
                filters={view.filters}
                onChange={(filters) => setView({ filters })}
                open={filterOpen}
                onOpenChange={setFilterOpen}
                folders={folders ?? null}
                onNeedFolders={loadFolders}
              />
              <DateRangePicker
                value={view.range}
                onChange={onDate}
                customDateRange={view.from && view.to ? { from: new Date(`${view.from}T00:00:00`), to: new Date(`${view.to}T00:00:00`) } : undefined}
                className="w-auto"
              />
              <Button variant="secondary" onClick={exportCsv} disabled={!total}><ArrowDownTrayIcon />Export</Button>
            </>
          }
          empty={filtered
            ? { title: 'No pages match these filters', description: 'Loosen a filter or pick a longer date range.', filtered: true, onClear: () => setView({ filters: [] }) }
            : { title: 'No page data yet', description: sources.gsc ? 'Numbers appear within the hour once Search Console, GA4 or AI tracking has data for this period.' : 'Connect Search Console or GA4, or track prompts, to see your pages here.' }}
        />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {total ? `${total.toLocaleString('en-US')} ${total === 1 ? 'page' : 'pages'}${filtered ? ' match' : ''}. ` : ''}
        Updated hourly. Search Console lags about two days, so the period ends two days ago.
      </p>
      {drawerMounted && <PageDrawer
        path={openPath}
        open={!!openPath}
        onOpenChange={(o) => { if (!o) setDrawer(null) }}
        periodQuery={periodQuery}
      />}
    </PageBody>
  )
}
