'use client'
import { ArrowTopRightOnSquareIcon, EyeIcon, TrophyIcon, ChartBarIcon } from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/20/solid'

import React, { useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { format, parseISO } from 'date-fns'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Delta } from '@/components/ui/delta'
import { EmptyState } from '@/components/ui/empty-state'
import { Pager } from '@/components/ui/pager'
import { Skeleton } from '@/components/ui/skeleton'
import { Stat, StatGroup } from '@/components/ui/stat'
import { SeriesPickerChart } from '@/components/ui/charts/series-picker-chart'
import { formatDate, niceMax } from '@/components/ui/charts/format'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { platformLogo, platformName } from '@/lib/platforms'
import { cn } from '@/lib/utils'
import { useShoppingProduct, useShoppingProductChats, type ProductDetail, type ShoppingFilters } from '@/hooks/useShoppingData'
import { Favicon, ProductImg } from '../Widgets'
import { fmtPct, fmtPosition, fmtPrice, fmtPriceRange } from '../format'

/*
 * One product, opened from the Products table: the same shape as AI Visibility's prompt drawer. Its
 * numbers across the top, a trend with metric tabs (the product beside the products it meets most),
 * then tabs for the answers that named it (a row opens the full answer), what it is up against, what
 * the AI searched, the sources it read and the stores selling it.
 */

// The full answer viewer carries the markdown stack; it loads when an answer is first opened.
const ResponseDetailDrawer = dynamic(() => import('@/components/ai-visibility/ResponseDetailDrawer').then((m) => m.ResponseDetailDrawer), { ssr: false })

type Metric = 'visibility' | 'win_rate' | 'position'
const METRICS: { key: Metric; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'visibility', label: 'Visibility', icon: EyeIcon },
  { key: 'win_rate', label: 'Win rate', icon: TrophyIcon },
  { key: 'position', label: 'Position', icon: ChartBarIcon },
]
type Section = 'answers' | 'competitors' | 'fanouts' | 'sources' | 'merchants'

const grainOf = (g?: string) => (g === 'month' ? 'monthly' : g === 'week' ? 'weekly' : 'daily') as 'daily' | 'weekly' | 'monthly'

export function ProductDrawer({ productId, filters, onClose }: { productId: string | null; filters: ShoppingFilters; onClose: () => void }) {
  const { data, isLoading, isFetching } = useShoppingProduct(filters, productId)
  // The query keeps the last product while the next loads; never show one product under another's id.
  const current = data && data.product.product_id === productId ? data : null
  const loading = !current && (isLoading || isFetching)

  return (
    <Sheet open={!!productId} onOpenChange={(o) => { if (!o) onClose() }}>
      <SheetContent size="xl">
        {current ? (
          <DrawerBody data={current} filters={filters} />
        ) : (
          <>
            <SheetHeader><SheetTitle>{loading ? <Skeleton className="h-6 w-80" /> : 'Product not found'}</SheetTitle></SheetHeader>
            <SheetBody>
              {loading
                ? <div className="space-y-4 py-2"><Skeleton className="h-20" /><Skeleton className="h-64" /><Skeleton className="h-40" /></div>
                : <EmptyState variant="section" art="bag" title="Product not found" description="It may have been removed from your catalog." />}
            </SheetBody>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function DrawerBody({ data, filters }: { data: ProductDetail; filters: ShoppingFilters }) {
  const { product: p, kpi } = data
  const named = (kpi?.appearances ?? 0) > 0
  const currency = kpi?.price_currency || p.catalog_currency || 'USD'
  const [metric, setMetric] = useState<Metric>('visibility')
  const [section, setSection] = useState<Section>('answers')
  useEffect(() => { setMetric('visibility'); setSection('answers') }, [p.product_id])

  return (
    <>
      <SheetHeader>
        <div className="flex items-start gap-4 pr-8">
          <ProductImg url={p.image_url ?? undefined} alt={p.name} className="size-14 shrink-0 rounded-xl inset-ring inset-ring-border" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2 text-sm text-foreground-secondary">
              {p.brand_name && <span className="flex items-center gap-1.5"><Favicon name={p.brand_name} domain={p.brand_domain} />{p.brand_name}</span>}
              {p.is_catalog ? <Badge tone="blue" size="sm">Your catalog</Badge> : !p.is_own && <Badge size="sm">Competitor</Badge>}
              {p.categories.map((c) => <Badge key={c.id} size="sm">{c.name}</Badge>)}
            </div>
            <SheetTitle className="line-clamp-2" title={p.name}>{p.name}</SheetTitle>
          </div>
          {p.link && (
            <Button asChild variant="secondary" size="sm" className="shrink-0">
              <a href={p.link} target="_blank" rel="noreferrer">Product page <ArrowTopRightOnSquareIcon /></a>
            </Button>
          )}
        </div>
      </SheetHeader>

      <SheetBody>
        <div className="overflow-hidden rounded-xl inset-ring inset-ring-border">
          <StatGroup columns={5}>
            <Stat label="Visibility" info="Share of AI answers in scope that name it." value={named ? fmtPct(kpi!.visibility) : '0%'} delta={<Delta value={kpi?.visibility_delta} suffix="%" decimals={1} />} />
            <Stat label="Win rate" info="How often it is the top recommendation when named." value={named ? fmtPct(kpi!.win_rate, 0) : null} delta={<Delta value={kpi?.win_rate_delta} suffix="%" decimals={0} />} />
            <Stat label="Position" info="Average rank among the products in an answer. Lower is better." value={kpi && kpi.avg_position > 0 ? fmtPosition(kpi.avg_position, '#') : null} delta={<Delta value={kpi?.position_delta} lowerIsBetter decimals={1} />} />
            <Stat label="Rating" info="Star rating the AI shows or quotes." value={kpi && kpi.rating > 0 ? <span className="inline-flex items-center gap-1"><StarIcon className="size-5 text-star" />{kpi.rating.toFixed(1)}</span> : null} />
            <Stat
              label="Mentioned price"
              info="The average price AI answers quote for it."
              value={kpi && kpi.mentioned_price > 0 ? fmtPrice(kpi.mentioned_price, currency) : null}
              description={p.catalog_price ? `Catalog ${fmtPriceRange(p.catalog_price, p.catalog_price_max, p.catalog_currency || currency)}` : undefined}
            />
          </StatGroup>
        </div>

        <Tabs value={metric} onValueChange={(v) => setMetric(v as Metric)} className="mt-6">
          <TabsList variant="secondary">
            {METRICS.map((m) => <TabsTrigger key={m.key} value={m.key} icon={m.icon}>{m.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <div className="py-5">
          <TrendChart data={data} metric={metric} filters={filters} />
        </div>

        <Tabs value={section} onValueChange={(v) => setSection(v as Section)} className="mt-2 mb-3">
          <TabsList variant="secondary">
            <TabsTrigger value="answers" count={data.chats.total}>Answers</TabsTrigger>
            <TabsTrigger value="competitors" count={data.competitors.length + data.brands.length}>Competitors</TabsTrigger>
            <TabsTrigger value="fanouts" count={data.fanouts.length}>Fan-out queries</TabsTrigger>
            <TabsTrigger value="sources" count={data.sources.length}>Sources</TabsTrigger>
            <TabsTrigger value="merchants" count={data.merchants.length}>Merchants</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="pb-4">
          {section === 'answers' && <Answers data={data} filters={filters} />}
          {section === 'competitors' && <Competitors data={data} />}
          {section === 'fanouts' && <FanoutsTable data={data} />}
          {section === 'sources' && <SourcesTable data={data} />}
          {section === 'merchants' && <MerchantsTable data={data} />}
        </div>
      </SheetBody>
    </>
  )
}

const PAGE = 10
const answersLabel = (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'}`
const usedPct = (n: number, total: number) => (total > 0 ? `${Math.round((100 * n) / total)}%` : '-')

/*
 * The product beside the products it meets most, as on the prompt drawer: tick a row to plot it.
 * Win rate and visibility are percentages; position is a rank, lower is better, so its axis runs
 * the other way.
 */
function TrendChart({ data, metric, filters }: { data: ProductDetail; metric: Metric; filters: ShoppingFilters }) {
  const id = data.product.product_id
  const isPos = metric === 'position'
  const field = metric === 'visibility' ? 'visibility' : metric === 'win_rate' ? 'win_rate' : 'avg_position'
  const products = useMemo(() => {
    const named = new Map<string, { name: string; image: string | null }>([[id, { name: data.product.name, image: data.product.image_url ?? null }]])
    for (const c of data.competitors) named.set(c.id, { name: c.name, image: c.image_url ?? null })
    return [...new Set(data.trend.map((t) => t.product_id))].filter((k) => named.has(k)).map((k) => ({ key: k, ...named.get(k)! }))
  }, [data, id])
  const [selected, setSelected] = useState<string[]>([id])
  useEffect(() => { setSelected([id]) }, [id])

  const chartData = useMemo(() => {
    const byDate = new Map<string, Record<string, string | number | null>>()
    for (const t of data.trend) {
      if (!byDate.has(t.date)) byDate.set(t.date, { date: t.date })
      const v = Number(t[field])
      byDate.get(t.date)![t.product_id] = isPos && !(v > 0) ? null : v
    }
    return [...byDate.values()].sort((a, b) => (String(a.date) < String(b.date) ? -1 : 1))
  }, [data.trend, field, isPos])

  const avg = (key: string) => {
    const vals = data.trend.filter((t) => t.product_id === key).map((t) => Number(t[field])).filter((v) => (isPos ? v > 0 : Number.isFinite(v)))
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  }
  const rows = products.map((pr) => ({ ...pr, value: avg(pr.key) }))
  const max = Math.max(1, ...rows.map((r) => r.value ?? 0))
  const label = METRICS.find((m) => m.key === metric)!.label

  return (
    <SeriesPickerChart
      title={`${label} over time`}
      description="This product beside the products it meets most"
      types={['area', 'bar']}
      defaultType="area"
      data={chartData}
      xFormat={(d) => formatDate(d, grainOf(filters.granularity))}
      format={isPos ? 'position' : 'percent'}
      reversed={isPos}
      yDomain={isPos ? [1, 'dataMax'] : [0, niceMax]}
      tooltipSort={isPos ? 'asc' : 'desc'}
      empty={isPos ? 'No ranks in this period' : 'Not named in this period'}
      nameHeader="Product"
      valueHeader={isPos ? 'Avg rank' : label}
      rows={rows.map((r) => ({
        key: r.key,
        name: r.name,
        icon: <ProductImg url={r.image ?? undefined} className="size-4 shrink-0 rounded-sm" />,
        label: <>{r.name}{r.key === id && <span className="ml-1 text-xs text-muted-foreground">This product</span>}</>,
        value: r.value == null ? '-' : isPos ? fmtPosition(r.value, '#') : fmtPct(r.value, metric === 'win_rate' ? 0 : 1),
        bar: r.value == null ? 0 : isPos ? ((max - r.value + 1) / max) * 100 : (r.value / max) * 100,
      }))}
      selected={selected}
      onSelectedChange={setSelected}
      max={4}
    />
  )
}

/** Products and brands in the same answers, each under its own heading. */
function Competitors({ data }: { data: ProductDetail }) {
  const items = data.competitors
  const brands = data.brands
  const maxP = Math.max(1, ...items.map((c) => c.n))
  const maxB = Math.max(1, ...brands.map((b) => b.n))
  const [pPage, setPPage] = useState(1)
  const [bPage, setBPage] = useState(1)
  if (!items.length && !brands.length) return <EmptyState variant="section" art="bag" height="fit" title="Named alone so far" />
  return (
    <div className="flex flex-col gap-10 pt-2">
      <section className="flex flex-col gap-3">
        <div>
          <h3 className="heading-card">Competing products</h3>
          <p className="text-sm text-foreground-secondary">Products named in the same answers, and how often each ranks above this one</p>
        </div>
        {items.length === 0 ? <p className="text-sm text-muted-foreground">No other products in its answers</p> : (
          <ul className="flex flex-col gap-1.5">
            {items.slice((pPage - 1) * PAGE, pPage * PAGE).map((c) => (
              <li key={c.id} className="relative flex items-center gap-3 overflow-hidden rounded-lg px-3 py-2.5">
                <span className="absolute inset-y-0.5 left-0 rounded-lg bg-selected" style={{ width: `${(c.n / maxP) * 100}%` }} />
                <ProductImg url={c.image_url ?? undefined} className="relative size-9 rounded-md" />
                <span className="relative flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-foreground">{c.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{c.brand_name}</span>
                </span>
                <span className="relative flex shrink-0 flex-col items-end">
                  <span className="text-sm tabular-nums text-foreground">{answersLabel(c.n)}</span>
                  <span className={cn('text-xs tabular-nums', c.beats / c.n >= 0.5 ? 'text-delta-down' : 'text-muted-foreground')}>ranks above it in {Math.round((100 * c.beats) / c.n)}%</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <Pager page={pPage} pageSize={PAGE} total={items.length} onPage={setPPage} noun="products" className="border-t border-border pt-3" />
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h3 className="heading-card">Competing brands</h3>
          <p className="text-sm text-foreground-secondary">Other brands whose products share its answers</p>
        </div>
        {brands.length === 0 ? <p className="text-sm text-muted-foreground">No other brands in its answers</p> : (
          <ul className="flex flex-col gap-4">
            {brands.slice((bPage - 1) * PAGE, bPage * PAGE).map((b) => (
              <li key={b.id} className="flex items-center gap-3 text-sm">
                <Favicon name={b.name} domain={b.domain} size={20} className="rounded-full" />
                <span className="w-44 truncate text-foreground">{b.name}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-track">
                  <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${(b.n / maxB) * 100}%` }} />
                </span>
                <span className="w-24 text-right tabular-nums text-foreground-secondary">{answersLabel(b.n)}</span>
              </li>
            ))}
          </ul>
        )}
        <Pager page={bPage} pageSize={PAGE} total={brands.length} onPage={setBPage} noun="brands" className="border-t border-border pt-3" />
      </section>
    </div>
  )
}

/** A table paged like the prompt drawer's citations: PAGE rows, the pager under a rule. */
function PagedTable<T>({ rows, empty, art, head, row }: {
  rows: T[]
  empty: string
  art: 'link' | 'bag' | 'chat'
  head: React.ReactNode
  row: (r: T) => React.ReactNode
}) {
  const [page, setPage] = useState(1)
  useEffect(() => { setPage(1) }, [rows])
  if (!rows.length) return <EmptyState variant="section" art={art} height="fit" title={empty} />
  return (
    <>
      <Table>
        <TableHeader><TableRow>{head}</TableRow></TableHeader>
        <TableBody>{rows.slice((page - 1) * PAGE, page * PAGE).map(row)}</TableBody>
      </Table>
      <Pager page={page} pageSize={PAGE} total={rows.length} onPage={setPage} className="mt-1 border-t border-border py-3" />
    </>
  )
}

function FanoutsTable({ data }: { data: ProductDetail }) {
  const total = data.chats.total
  return (
    <PagedTable
      rows={data.fanouts}
      empty="No searches recorded"
      art="chat"
      head={<><TableHead>Query</TableHead><TableHead className="w-28 text-right">Answers</TableHead><TableHead className="w-20 text-right">Used</TableHead></>}
      row={(f) => (
        <TableRow key={f.query}>
          <TableCell><span className="block truncate text-sm text-foreground" title={f.query}>{f.query}</span></TableCell>
          <TableCell className="text-right text-xs tabular-nums text-foreground-secondary">{f.n}</TableCell>
          <TableCell className="text-right text-xs tabular-nums text-foreground-secondary">{usedPct(f.n, total)}</TableCell>
        </TableRow>
      )}
    />
  )
}

function SourcesTable({ data }: { data: ProductDetail }) {
  const total = data.chats.total
  return (
    <PagedTable
      rows={data.sources}
      empty="No sources cited"
      art="link"
      head={<><TableHead>Source</TableHead><TableHead className="w-28 text-right">Answers</TableHead><TableHead className="w-20 text-right">Used</TableHead></>}
      row={(s) => (
        <TableRow key={s.domain}>
          <TableCell>
            <div className="flex min-w-0 items-center gap-2">
              <Favicon name={s.domain} domain={s.domain} />
              {s.url
                ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="truncate text-sm text-foreground hover:underline" title={s.url}>{s.domain}</a>
                : <span className="truncate text-sm text-foreground">{s.domain}</span>}
            </div>
          </TableCell>
          <TableCell className="text-right text-xs tabular-nums text-foreground-secondary">{s.n}</TableCell>
          <TableCell className="text-right text-xs tabular-nums text-foreground-secondary">{usedPct(s.n, total)}</TableCell>
        </TableRow>
      )}
    />
  )
}

function MerchantsTable({ data }: { data: ProductDetail }) {
  return (
    <PagedTable
      rows={data.merchants}
      empty="Not shown in shopping cards"
      art="bag"
      head={<><TableHead>Merchant</TableHead><TableHead className="w-32 text-right">Price</TableHead><TableHead className="w-28 text-right">Answers</TableHead><TableHead className="w-20" /></>}
      row={(m) => (
        <TableRow key={m.id}>
          <TableCell>
            <div className="flex min-w-0 items-center gap-2">
              <Favicon name={m.name} domain={m.domain} />
              <span className="truncate text-sm text-foreground">{m.name}</span>
            </div>
          </TableCell>
          <TableCell className="text-right text-xs tabular-nums text-foreground-secondary">{m.price_string || '-'}</TableCell>
          <TableCell className="text-right text-xs tabular-nums text-foreground-secondary">{m.n}</TableCell>
          <TableCell className="text-right">
            {m.buy_link ? <Button asChild variant="link"><a href={m.buy_link} target="_blank" rel="noopener noreferrer">Visit</a></Button> : null}
          </TableCell>
        </TableRow>
      )}
    />
  )
}

const SOURCE_LABEL: Record<string, string> = { answer: 'In the answer', carousel: 'Shopping card', both: 'Answer and card' }

/*
 * The answers that named it, as the prompt drawer lists responses: grouped under their date, paged
 * from the server, and a row opens the full answer in the shared response viewer.
 */
function Answers({ data, filters }: { data: ProductDetail; filters: ShoppingFilters }) {
  const [page, setPage] = useState(1)
  const [open, setOpenRaw] = useState<ProductDetail['chats']['rows'][number] | null>(null)
  const [answerOpened, setAnswerOpened] = useState(false)
  const setOpen = (c: ProductDetail['chats']['rows'][number] | null) => { if (c) setAnswerOpened(true); setOpenRaw(c) }
  const { data: more, isFetching } = useShoppingProductChats(filters, data.product.product_id, page - 1, PAGE)
  const chats = page === 1 ? data.chats : more ?? data.chats
  const currency = data.kpi?.price_currency || 'USD'
  if (chats.rows.length === 0) return <EmptyState variant="section" art="chat" height="fit" title="Not named in this period" />

  let lastDate = ''
  const out: React.ReactNode[] = []
  for (const c of chats.rows) {
    const day = c.event_time.slice(0, 10)
    if (day !== lastDate) {
      lastDate = day
      out.push(
        <TableRow key={`d-${day}-${c.execution_id}`}>
          <TableCell colSpan={5} className="text-xs text-foreground-secondary">{format(parseISO(day), 'MMM dd, yyyy')}</TableCell>
        </TableRow>,
      )
    }
    out.push(
      <TableRow key={c.execution_id} className="cursor-pointer" onClick={() => setOpen(c)}>
        <TableCell className="text-xs text-muted-foreground">{format(parseISO(c.event_time.replace(' ', 'T')), 'HH:mm')}</TableCell>
        <TableCell>
          <span className="block truncate text-sm text-foreground" title={c.prompt_text}>{c.prompt_text || 'Prompt removed'}</span>
          {c.context && <span className="block truncate text-xs text-foreground-secondary" title={c.context}>&ldquo;{c.context}&rdquo;</span>}
        </TableCell>
        <TableCell className="text-xs tabular-nums text-foreground-secondary">#{c.position}</TableCell>
        <TableCell className="text-xs text-foreground-secondary">
          {SOURCE_LABEL[c.source] ?? c.source}
          {c.mentioned_price > 0 && <span className="block tabular-nums text-muted-foreground">{fmtPrice(c.mentioned_price, c.currency || currency)}</span>}
        </TableCell>
        <TableCell>
          <div className="flex items-center gap-1.5 text-xs text-foreground-secondary">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={platformLogo(c.platform)} alt="" className="size-4 rounded-sm" />
            {platformName(c.platform)}
          </div>
        </TableCell>
      </TableRow>,
    )
  }

  return (
    <>
      <Table className={cn('table-fixed', isFetching && 'opacity-60')}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-18">Time</TableHead>
            <TableHead>Prompt</TableHead>
            <TableHead className="w-22">Position</TableHead>
            <TableHead className="w-36">Shown as</TableHead>
            <TableHead className="w-40">Platform</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{out}</TableBody>
      </Table>
      <Pager page={page} pageSize={PAGE} total={chats.total} onPage={setPage} className="mt-1 border-t border-border py-3" />
      {open !== null || answerOpened ? <ResponseDetailDrawer
        response={open ? { id: open.execution_id, prompt_text: open.prompt_text, model: open.platform, executed_at: open.event_time } : null}
        open={!!open}
        onClose={() => setOpen(null)}
      /> : null}
    </>
  )
}
