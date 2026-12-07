'use client'
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/20/solid'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { DataTable, ExportButton, NameCell, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Delta } from '@/components/ui/delta'
import { SegmentedControl } from '@/components/ui/segmented'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import {
  useShoppingCatalog, useShoppingProducts, useShoppingRequest, useViewTiming, isRefreshing, prefetchShoppingProduct,
  exportShoppingProducts, rememberedScope, rememberScope, DEFAULT_PRODUCT_SORT, DEFAULT_PRODUCT_PAGE_SIZE,
  type ProductQuery, type ProductScope, type ShoppingFilters,
} from '@/hooks/useShoppingData'
import type { ProductRow } from '@/lib/shopping/products/api'
import type { CategoryNode } from '@/lib/shopping/catalog/read'
import { Favicon, ProductImg } from '../Widgets'
import { fmtPrice, fmtPriceRange, fmtPct, fmtPosition } from '../format'

const ProductDrawer = dynamic(() => import('./ProductDrawer').then((m) => m.ProductDrawer), { ssr: false })

/**
 * Shopping -> Products: the category rail beside the product table. Scope switches between the
 * user's catalog (named or not), every product the AI named, and competitors only (products from
 * any brand but the workspace's own). Setup (the first catalog) is SetupGate's, before this renders;
 * updating the catalog later is the toolbar's Update catalog button. A row opens the product drawer,
 * kept in the URL (?product=) so a link or a refresh lands on it.
 *
 * The table asks for its rows at once: the scope is the one last shown for this workspace, or 'auto'
 * (the server picks the catalog when there is one). The category rail fills in when the catalog loads.
 */
export function ProductsView({ filters }: { filters: ShoppingFilters }) {
  const ws = filters.workspaceId || ''
  const qc = useQueryClient()
  const { data: catalog } = useShoppingCatalog(ws)

  // When an import finishes, the table re-attributes: refetch it once, on the transition.
  const lastStatus = useRef<string | undefined>(undefined)
  useEffect(() => {
    const st = catalog?.lastImport?.status
    if (lastStatus.current && lastStatus.current !== 'done' && st === 'done') {
      qc.invalidateQueries({ queryKey: ['shopping-products'] })
      qc.invalidateQueries({ queryKey: ['shopping-product'] })
    }
    lastStatus.current = st
  }, [catalog?.lastImport?.status, qc])

  return <ProductsBrowser filters={filters} categories={catalog?.categories ?? []} catalogCount={catalog?.productCount} />
}

function ProductsBrowser({
  filters, categories, catalogCount,
}: {
  filters: ShoppingFilters
  categories: CategoryNode[]
  /** Undefined until the catalog has loaded. */
  catalogCount: number | undefined
}) {
  const ws = filters.workspaceId || ''
  const params = useSearchParams()
  const openId = params?.get('product') ?? null
  // The drawer lives in the query string; replaceState updates it without a server round trip.
  const setOpenId = useCallback((id: string | null) => {
    const next = new URLSearchParams(window.location.search)
    if (id) next.set('product', id); else next.delete('product')
    const qs = next.toString()
    window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname)
  }, [])

  const drawerOpened = useRef(false)
  if (openId) drawerOpened.current = true
  const drawerUsed = drawerOpened.current

  const [scopeSel, setScopeSel] = useState<ProductScope | 'auto'>(() => rememberedScope(ws))
  const [category, setCategory] = useState<string | null>(null)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<{ colId: string; dir: 'asc' | 'desc' }>(DEFAULT_PRODUCT_SORT)
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(DEFAULT_PRODUCT_PAGE_SIZE)
  useEffect(() => { const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(0) }, 250); return () => clearTimeout(t) }, [searchInput])

  const { sampleMode, params: request } = useShoppingRequest(filters)
  // A new date range, platform, topic or prompt scope starts from the first page.
  const filterKey = JSON.stringify(request)
  const lastFilterKey = useRef(filterKey)
  useEffect(() => {
    if (lastFilterKey.current !== filterKey) { lastFilterKey.current = filterKey; setPage(0) }
  }, [filterKey])

  const query: ProductQuery = { scope: scopeSel, categoryIds: category ? [category] : [], search, sort, page, pageSize }
  const q = useShoppingProducts(filters, query)
  useViewTiming('shopping-products', q)
  const { data, isLoading } = q
  const scope: ProductScope = scopeSel === 'auto' ? (data?.scope ?? 'catalog') : scopeSel
  // Remember what was shown, so the next visit asks for it directly.
  useEffect(() => { if (data?.scope && !q.isPlaceholderData) rememberScope(ws, data.scope) }, [ws, data?.scope, q.isPlaceholderData])
  const hasCatalog = (catalogCount ?? 0) > 0 || data?.scope === 'catalog'
  // The catalog went away (deleted): drop back to every named product.
  useEffect(() => { if (catalogCount === 0 && scopeSel === 'catalog') setScopeSel('all') }, [catalogCount, scopeSel])

  const rows = data?.products ?? []
  const summary = data?.summary
  const columns = useProductColumns(scope, setOpenId)

  const qc = useQueryClient()
  const granularity = filters.granularity || 'day'
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onRowHover = (e: React.MouseEvent) => {
    const id = (e.target as HTMLElement).closest('tr')?.querySelector<HTMLElement>('[data-product-id]')?.dataset.productId
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    if (!id) return
    hoverTimer.current = setTimeout(() => prefetchShoppingProduct(qc, request, granularity, id, sampleMode), 120)
  }

  const exportAll = async () => {
    const out = await exportShoppingProducts(request, { ...query, scope }, sampleMode)
    exportToCsv('products', [
      { key: 'name', label: 'Product' }, { key: 'brand_name', label: 'Brand' },
      { key: 'visibility', label: 'Visibility %' }, { key: 'win_rate', label: 'Win rate %' },
      { key: 'avg_position', label: 'Position' }, { key: 'rating', label: 'Rating' },
      { key: 'catalog_price', label: 'Catalog price' }, { key: 'mentioned_price', label: 'Mentioned price' },
      { key: 'price_currency', label: 'Currency' }, { key: 'appearances', label: 'Appearances' },
    ], out)
  }

  const chooseScope = (v: ProductScope) => {
    setScopeSel(v); rememberScope(ws, v); setPage(0)
    if (v !== 'catalog') setCategory(null)
  }
  const scopes = [
    ...(hasCatalog ? [{ value: 'catalog' as const, label: 'My catalog' }] : []),
    { value: 'all' as const, label: 'All products' },
    { value: 'competitors' as const, label: 'Competitors' },
  ]

  return (
    <div className="flex min-h-full">
      {(catalogCount ?? 0) > 0 && (
        <CategoryRail
          categories={categories}
          total={catalogCount ?? 0}
          selected={category}
          onSelect={(id) => { setCategory(id); setPage(0); if (id) setScopeSel('catalog') }}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 pb-5 sm:px-6" onMouseOver={onRowHover}>
        <DataTable<ProductRow>
          columns={columns}
          rows={rows}
          loading={isLoading && !rows.length}
          refreshing={isRefreshing(q)}
          getRowId={(r) => r.product_id}
          onRowClick={(r) => setOpenId(r.product_id)}
          pagination="server"
          page={page}
          pageSize={pageSize}
          total={summary?.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(0) }}
          onSortChange={(s) => { setSort(s ?? DEFAULT_PRODUCT_SORT); setPage(0) }}
          initialSort={sort}
          pinFirstColumn
          rowHeight={60}
          initialColumnVisibility={{ appearances: false }}
          toolbar={
            <Input
              icon={MagnifyingGlassIcon}
              placeholder="Search products"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-56"
            />
          }
          toolbarRight={
            <>
              <SegmentedControl value={scope} options={scopes} onChange={chooseScope} />
              <ExportButton onClick={exportAll} />
            </>
          }
          empty={{
            title: search ? 'No products match' : scope === 'competitors' ? 'No competitor products yet' : 'No products yet',
            description: search ? 'Try another name.' : 'Products appear once AI answers to your prompts name them.',
          }}
        />
      </div>

      {/* Loaded on the first open (or a row hover), then kept mounted so it can animate closed. */}
      {drawerUsed && <ProductDrawer productId={openId} filters={filters} onClose={() => setOpenId(null)} />}
    </div>
  )
}

/** The table's columns, Peec's set plus what we know better: the price gap and the answers' neighbours. */
export function useProductColumns(scope: ProductScope, onOpen?: (id: string) => void) {
  return useMemo<ColumnDef<ProductRow>[]>(() => [
    {
      accessorKey: 'name', header: 'Product', size: 320, meta: { label: 'Product' },
      cell: ({ row }) => {
        const r = row.original
        return (
          <NameCell
            leading={<ProductImg url={r.image_url ?? undefined} className="size-10 rounded-lg" />}
            secondary={
              <span className="flex items-center gap-1.5">
                {r.brand_name || 'Unbranded'}
                {r.is_catalog && scope === 'all' && <Badge tone="blue" size="sm">Your catalog</Badge>}
              </span>
            }
            label={<span data-product-id={r.product_id} className={cn(r.appearances === 0 && 'text-foreground-secondary')}>{r.name}</span>}
            title={r.name}
            onExpand={onOpen ? () => onOpen(r.product_id) : undefined}
          />
        )
      },
    },
    {
      accessorKey: 'visibility', header: 'Visibility', size: 150,
      meta: { align: 'right', info: { body: 'Share of AI answers in scope that name this product.', formula: 'Answers naming it ÷ all answers' } },
      cell: ({ row }) => <Metric value={row.original.appearances ? fmtPct(row.original.visibility) : '0%'} delta={<Delta value={row.original.visibility_delta} suffix="%" decimals={1} />} />,
    },
    {
      accessorKey: 'win_rate', header: 'Win rate', size: 130,
      meta: { align: 'right', info: { body: 'How often it is the top recommendation when named.', formula: 'Answers where it ranks #1 ÷ answers naming it' } },
      cell: ({ row }) => row.original.appearances
        ? <Metric value={fmtPct(row.original.win_rate, 0)} delta={<Delta value={row.original.win_rate_delta} suffix="%" decimals={0} />} />
        : <Dash />,
    },
    {
      accessorKey: 'avg_position', header: 'Position', size: 130,
      meta: { align: 'right', info: 'Average rank among the products in an answer. Lower is better.' },
      cell: ({ row }) => row.original.avg_position > 0
        ? <Metric value={fmtPosition(row.original.avg_position, '#')} delta={<Delta value={row.original.position_delta} lowerIsBetter decimals={1} />} />
        : <Dash />,
    },
    {
      accessorKey: 'rating', header: 'Rating', size: 90, meta: { align: 'right', info: 'Star rating the AI shows or quotes for it.' },
      cell: ({ row }) => row.original.rating > 0
        ? <span className="inline-flex items-center justify-end gap-1 tabular-nums"><StarIcon className="size-3.5 text-star" />{row.original.rating.toFixed(1)}</span>
        : <Dash />,
    },
    {
      accessorKey: 'catalog_price', header: 'Catalog price', size: 130, meta: { align: 'right', info: 'The price in your catalog.' },
      cell: ({ row }) => row.original.catalog_price > 0
        ? <span className="tabular-nums">{fmtPriceRange(row.original.catalog_price, row.original.catalog_price_max, row.original.catalog_currency || row.original.price_currency)}</span>
        : <Dash />,
    },
    {
      accessorKey: 'mentioned_price', header: 'Mentioned price', size: 150,
      meta: { align: 'right', info: 'The average price AI answers quote for it. Flagged when it differs from your catalog by 5% or more.' },
      cell: ({ row }) => <MentionedPrice r={row.original} />,
    },
    {
      accessorKey: 'appearances', header: 'Appearances', size: 140, meta: { align: 'right', label: 'Appearances', info: 'Answers that named it.' },
      cell: ({ row }) => <Metric value={row.original.appearances.toLocaleString()} delta={<Delta value={row.original.appearances_delta} decimals={0} />} />,
    },
    {
      id: 'competing_products', header: 'Competing products', size: 150, enableSorting: false,
      meta: { label: 'Competing products', info: 'Products named in the same answers most often.' },
      cell: ({ row }) => <ProductStack items={row.original.competing_products} />,
    },
    {
      id: 'competing_brands', header: 'Competing brands', size: 140, enableSorting: false,
      meta: { label: 'Competing brands', info: 'Other brands whose products share its answers.' },
      cell: ({ row }) => <BrandStack items={row.original.competing_brands} />,
    },
    {
      id: 'top_fanout', header: 'Top fan-out query', size: 240, enableSorting: false,
      meta: { label: 'Top fan-out query', info: 'The web search the AI ran most often before naming it.' },
      cell: ({ row }) => {
        const q = row.original.top_fanouts[0]
        return q ? <span className="block truncate text-foreground-secondary" title={q.query}>{q.query}</span> : <Dash />
      },
    },
  ], [scope, onOpen])
}

function Metric({ value, delta }: { value: React.ReactNode; delta?: React.ReactNode }) {
  return (
    <span className="inline-flex items-baseline justify-end gap-1.5">
      <span className="tabular-nums text-foreground">{value}</span>
      <span className="min-w-12 text-left">{delta}</span>
    </span>
  )
}

function Dash() {
  return <span className="text-muted-foreground">-</span>
}

function MentionedPrice({ r }: { r: ProductRow }) {
  if (!(r.mentioned_price > 0)) return <Dash />
  const sameCurrency = !r.catalog_currency || r.catalog_currency === r.price_currency
  const gap = r.catalog_price > 0 && sameCurrency ? (r.mentioned_price - r.catalog_price) / r.catalog_price : 0
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      <span className="tabular-nums">{fmtPrice(r.mentioned_price, r.price_currency)}</span>
      {Math.abs(gap) >= 0.05 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span><Badge tone={gap < 0 ? 'amber' : 'red'} size="sm">{gap > 0 ? '+' : ''}{Math.round(gap * 100)}%</Badge></span>
          </TooltipTrigger>
          <TooltipContent>AI quotes {gap > 0 ? 'more' : 'less'} than your catalog price</TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}

function ProductStack({ items }: { items: ProductRow['competing_products'] }) {
  if (!items.length) return <Dash />
  return (
    <div className="flex items-center gap-2">
      <div className="flex -space-x-2">
        {items.slice(0, 3).map((p) => (
          <Tooltip key={p.id}>
            <TooltipTrigger asChild>
              <span className="rounded-lg ring-2 ring-background"><ProductImg url={p.image_url ?? undefined} className="size-7 rounded-lg" /></span>
            </TooltipTrigger>
            <TooltipContent>{p.name} · in {p.n} shared answers</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </div>
  )
}

function BrandStack({ items }: { items: ProductRow['competing_brands'] }) {
  if (!items.length) return <Dash />
  return (
    <div className="flex items-center gap-2">
      <div className="flex -space-x-1.5">
        {items.slice(0, 4).map((b) => (
          <Tooltip key={b.id}>
            <TooltipTrigger asChild>
              <span className="inline-flex rounded-full bg-background ring-2 ring-background"><Favicon name={b.name} domain={b.domain} size={20} className="rounded-full" /></span>
            </TooltipTrigger>
            <TooltipContent>{b.name}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </div>
  )
}

/** Categories with counts; "All categories" first. Children indent under their parent. */
export function CategoryRail({
  categories, total, selected, onSelect,
}: {
  categories: CategoryNode[]
  total: number
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  const depth = (c: CategoryNode) => c.path.split(' > ').length - 1
  const item = (active: boolean) => cn(
    'flex w-full items-center justify-between gap-2 rounded-field px-2.5 py-1.5 text-left text-sm transition-colors',
    active ? 'bg-selected font-ui text-foreground' : 'text-foreground-secondary hover:bg-hover hover:text-foreground',
  )
  return (
    <aside className="hidden w-60 shrink-0 flex-col gap-1 border-r border-border px-3 py-5 md:flex">
      <span className="px-2.5 pb-2 text-xs font-ui text-muted-foreground">Categories</span>
      <button className={item(selected === null)} onClick={() => onSelect(null)}>
        <span className="truncate">All categories</span>
        <span className="text-xs tabular-nums text-muted-foreground">{total}</span>
      </button>
      <div className="mt-1 flex flex-col gap-0.5 overflow-y-auto">
        {categories.map((c) => (
          <button key={c.id} className={item(selected === c.id)} style={{ paddingLeft: `${10 + depth(c) * 12}px` }} onClick={() => onSelect(c.id)}>
            <span className="truncate">{c.name}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{c.count}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
