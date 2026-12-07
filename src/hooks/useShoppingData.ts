'use client'

import { useEffect, useRef } from 'react'
import { useQuery, keepPreviousData, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { usePromptTagFilter } from '@/stores/prompt-tag-filter-store'
import { toDay } from '@/lib/dates/calendar'
import { reportViewTiming } from '@/lib/perf/view-timing'
import type { ProductRow, getProduct } from '@/lib/shopping/products/api'
import type { CatalogOverview } from '@/lib/shopping/catalog/read'
import { getJson } from '@/lib/http'
import type { ShoppingBrandsView, computeMerchantsView, computeSeriesView } from '@/lib/shopping/analytics'
import type { ShoppingPromptRow } from '@/components/shopping/ShoppingPromptsTable'

/*
 * React Query for the Shopping section. Every query has an option factory (`shopping*Query`) so the
 * tab bar can prefetch exactly what a tab will ask for, and every key starts with 'shopping-' so it is
 * persisted across reloads (lib/query-persist). Dates are local calendar days (toDay), the same days
 * the brand rankings card asks for.
 */

export interface ShoppingFilters {
  workspaceId?: string | null
  startDate: Date
  endDate: Date
  topicId?: string        // 'all' or csv
  platform?: string       // 'all' or csv
  granularity?: string    // day | week | month (only the Brands charts and the product trend use it)
  brandDomain?: string    // focus brand for Visibility Score (own by default)
}

type Params = Record<string, string>

/** Request params for the filters: workspace, calendar days, topic, platform, brand and the prompt scope. */
function shoppingParams(f: ShoppingFilters, scopeParams?: Params, opts: { topics?: boolean } = {}): Params {
  const p: Params = {
    workspace_id: f.workspaceId || '',
    start_date: toDay(f.startDate),
    end_date: toDay(f.endDate),
  }
  if (opts.topics !== false && f.topicId && f.topicId !== 'all') p.topic_id = f.topicId
  if (f.platform && f.platform !== 'all') p.model = f.platform
  if (f.brandDomain) p.brand_domain = f.brandDomain
  return scopeParams ? { ...p, ...scopeParams } : p
}

/** The filters as request params plus sample mode: what every Shopping query is keyed on. */
export function useShoppingRequest(f: ShoppingFilters, opts?: { topics?: boolean }) {
  const sampleMode = useSampleMode()
  const { scopeParams } = usePromptTagFilter(f.workspaceId)
  return { sampleMode, params: shoppingParams(f, sampleMode ? undefined : scopeParams, opts) }
}

const qs = (p: Params) => new URLSearchParams(p).toString()
const COMMON = { staleTime: 60_000, gcTime: 5 * 60_000, placeholderData: keepPreviousData } as const

// Brands

export type ShoppingBrands = ShoppingBrandsView
export type ShoppingSeries = Awaited<ReturnType<typeof computeSeriesView>>
export type ShoppingMerchants = Awaited<ReturnType<typeof computeMerchantsView>>

export function shoppingBrandsQuery(params: Params, sampleMode: boolean) {
  return {
    queryKey: ['shopping-brands', params, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ShoppingBrands> => {
      if (sampleMode) return sample('shopping.brands')
      return (await getJson<{ analytics: ShoppingBrands }>(`/api/shopping/analytics?${qs({ ...params, view: 'brands' })}`, { signal })).analytics
    },
    enabled: sampleMode || !!params.workspace_id,
    ...COMMON,
  }
}

export function shoppingSeriesQuery(params: Params, granularity: string, sampleMode: boolean) {
  const p: Params = { ...params, granularity }
  return {
    queryKey: ['shopping-series', p, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ShoppingSeries> => {
      if (sampleMode) return sample('shopping.series', params.start_date, params.end_date, granularity)
      return (await getJson<{ analytics: ShoppingSeries }>(`/api/shopping/analytics?${qs({ ...p, view: 'series' })}`, { signal })).analytics
    },
    enabled: sampleMode || !!params.workspace_id,
    ...COMMON,
  }
}

export function shoppingMerchantsQuery(params: Params, merchantLimit: number, sampleMode: boolean) {
  const p = { ...params, merchant_limit: String(merchantLimit) }
  return {
    queryKey: ['shopping-merchants', p, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ShoppingMerchants> => {
      if (sampleMode) return sample('shopping.merchants', merchantLimit)
      return (await getJson<{ analytics: ShoppingMerchants }>(`/api/shopping/analytics?${qs({ ...p, view: 'merchants' })}`, { signal })).analytics
    },
    enabled: sampleMode || !!params.workspace_id,
    ...COMMON,
  }
}

export function useShoppingBrands(f: ShoppingFilters) {
  const { sampleMode, params } = useShoppingRequest(f)
  return useQuery(shoppingBrandsQuery(params, sampleMode))
}

export function useShoppingSeries(f: ShoppingFilters) {
  const { sampleMode, params } = useShoppingRequest(f)
  return useQuery(shoppingSeriesQuery(params, f.granularity || 'day', sampleMode))
}

export const DEFAULT_MERCHANT_LIMIT = 10

export function useShoppingMerchants(f: ShoppingFilters, merchantLimit = DEFAULT_MERCHANT_LIMIT) {
  const { sampleMode, params } = useShoppingRequest(f)
  return useQuery(shoppingMerchantsQuery(params, merchantLimit, sampleMode))
}

// Prompts

/** Every prompt in the window (the tab scopes topics in the browser, so the topic filter is not sent). */
export const PROMPTS_LIMIT = 5000

/** A row of /api/shopping/prompts: the counts may be missing. */
export type ShoppingPromptApiRow = Pick<ShoppingPromptRow, 'prompt_id' | 'prompt_text' | 'topic_id' | 'topic_name'>
  & Partial<Pick<ShoppingPromptRow, 'executions' | 'shopping_executions' | 'own_executions' | 'product_total' | 'mode_rate' | 'visibility' | 'tag_ids' | 'branding' | 'intent'>>

export function shoppingPromptsQuery(params: Params, sampleMode: boolean) {
  const p = { ...params, limit: String(PROMPTS_LIMIT), offset: '0' }
  return {
    queryKey: ['shopping-prompts', p, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<{ prompts: ShoppingPromptApiRow[]; truncated: boolean }> => {
      if (sampleMode) return sample('shopping.prompts')
      return getJson(`/api/shopping/prompts?${qs(p)}`, { signal })
    },
    enabled: sampleMode || !!params.workspace_id,
    ...COMMON,
  }
}

export function useShoppingPrompts(f: ShoppingFilters) {
  const { sampleMode, params } = useShoppingRequest(f, { topics: false })
  return useQuery(shoppingPromptsQuery(params, sampleMode))
}

// Products

export type ProductScope = 'all' | 'catalog' | 'competitors'

export interface ProductQuery {
  /** 'auto': the catalog when there is one, else all (the server decides and says which). */
  scope: ProductScope | 'auto'
  categoryIds: string[]
  search: string
  sort: { colId: string; dir: 'asc' | 'desc' }
  page: number
  pageSize: number
}

export interface ProductsResponse {
  products: ProductRow[]
  summary: { total: number; named: number; avg_visibility: number; win_rate: number; avg_position: number; total_executions: number }
  scope: ProductScope
}

export const DEFAULT_PRODUCT_SORT = { colId: 'visibility', dir: 'desc' as const }
export const DEFAULT_PRODUCT_PAGE_SIZE = 25

/** The table's scope the last time it was shown for this workspace, so a revisit asks for it at once. */
const scopeKey = (ws: string) => `shopping-products-scope:${ws}`
export function rememberedScope(ws: string | null | undefined): ProductScope | 'auto' {
  if (!ws) return 'auto'
  try {
    const v = localStorage.getItem(scopeKey(ws))
    return v === 'all' || v === 'catalog' || v === 'competitors' ? v : 'auto'
  } catch { return 'auto' }
}
export function rememberScope(ws: string | null | undefined, scope: ProductScope) {
  if (!ws) return
  try { localStorage.setItem(scopeKey(ws), scope) } catch { /* storage off: fine */ }
}

function productsParams(params: Params, q: ProductQuery): Params {
  const p: Params = {
    ...params, scope: q.scope, order_by: q.sort.colId, order_dir: q.sort.dir,
    limit: String(q.pageSize), offset: String(q.page * q.pageSize),
  }
  if (q.categoryIds.length) p.category_id = q.categoryIds.join(',')
  if (q.search) p.search = q.search
  return p
}

export function shoppingProductsQuery(params: Params, q: ProductQuery, sampleMode: boolean) {
  const p = productsParams(params, q)
  return {
    queryKey: ['shopping-products', p, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ProductsResponse> => {
      if (sampleMode) return sample('shopping.productsPage', q)
      return getJson(`/api/shopping/products?${qs(p)}`, { signal })
    },
    enabled: sampleMode || !!params.workspace_id,
    ...COMMON,
  }
}

/** One page of the Products table; paging, sort, search and category all run on the server. */
export function useShoppingProducts(f: ShoppingFilters, q: ProductQuery) {
  const { sampleMode, params } = useShoppingRequest(f)
  return useQuery(shoppingProductsQuery(params, q, sampleMode))
}

/** Every product matching the table's filters, in one request, for the CSV export. */
export async function exportShoppingProducts(params: Params, q: ProductQuery, sampleMode: boolean): Promise<ProductRow[]> {
  if (sampleMode) return sample('shopping.productsExport', q)
  const p = { ...productsParams(params, { ...q, page: 0 }), export: '1' }
  const res = await fetch(`/api/shopping/products?${qs(p)}`)
  if (!res.ok) throw new Error('Failed to export products')
  return (await res.json()).products
}

export type ProductDetail = NonNullable<Awaited<ReturnType<typeof getProduct>>>

function shoppingProductQuery(params: Params, granularity: string, productId: string | null, sampleMode: boolean) {
  const p = { ...params, granularity }
  return {
    queryKey: ['shopping-product', p, productId, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ProductDetail | null> => {
      if (sampleMode) return sample('shopping.product', productId || '')
      const res = await fetch(`/api/shopping/products/${productId}?${qs(p)}`, { signal })
      if (res.status === 404) return null
      if (!res.ok) throw new Error('Failed to fetch product')
      return res.json()
    },
    enabled: (sampleMode || !!params.workspace_id) && !!productId,
    ...COMMON,
  }
}

/** Everything the product drawer shows. */
export function useShoppingProduct(f: ShoppingFilters, productId: string | null) {
  const { sampleMode, params } = useShoppingRequest(f)
  return useQuery(shoppingProductQuery(params, f.granularity || 'day', productId, sampleMode))
}

/** Warm a product's drawer (row hover). */
export function prefetchShoppingProduct(qc: QueryClient, params: Params, granularity: string, productId: string, sampleMode: boolean) {
  void import('@/components/shopping/products/ProductDrawer')
  void qc.prefetchQuery(shoppingProductQuery(params, granularity, productId, sampleMode))
}

/** Further pages of the answers that named a product (the first page comes with the product). */
export function useShoppingProductChats(f: ShoppingFilters, productId: string, page: number, pageSize = 10) {
  const { sampleMode, params } = useShoppingRequest(f)
  const p = { ...params, part: 'chats', limit: String(pageSize), offset: String(page * pageSize) }
  return useQuery({
    queryKey: ['shopping-product-chats', p, productId, sampleMode],
    queryFn: async ({ signal }): Promise<ProductDetail['chats']> => {
      if (sampleMode) return (await sample<ProductDetail>('shopping.product', productId)).chats
      return getJson(`/api/shopping/products/${productId}?${qs(p)}`, { signal })
    },
    enabled: (sampleMode || !!params.workspace_id) && page > 0,
    ...COMMON,
  })
}

// Catalog

export function shoppingCatalogQuery(workspaceId: string | null | undefined, sampleMode: boolean) {
  return {
    queryKey: ['shopping-catalog', workspaceId, sampleMode] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<CatalogOverview> => {
      if (sampleMode) return sample('shopping.catalog')
      return getJson(`/api/shopping/catalog?workspace_id=${workspaceId}`, { signal })
    },
    enabled: sampleMode || !!workspaceId,
    staleTime: 30_000,
    refetchInterval: (q: { state: { data?: CatalogOverview } }) => {
      const st = q.state.data?.lastImport?.status
      return st === 'running' || st === 'matching' ? 2500 : false
    },
  }
}

/**
 * The catalog: categories with counts and the latest import. While an import runs it polls; the
 * Products tab refetches its table once, when an import turns 'done' (ProductsView).
 */
export function useShoppingCatalog(workspaceId?: string | null) {
  const sampleMode = useSampleMode()
  return useQuery(shoppingCatalogQuery(workspaceId, sampleMode))
}

// view state

/** A filter change is loading behind the previous answer: dim it, do not blank it. */
export function isRefreshing(q: Pick<UseQueryResult, 'isFetching' | 'isPlaceholderData'>) {
  return q.isFetching && q.isPlaceholderData
}

/**
 * Report how long a view took to show data (lib/perf/view-timing), once per view per page load:
 * 'persisted' when it painted from the reloaded cache, 'memory' from an earlier visit, 'network'
 * when it waited on a request.
 */
export function useViewTiming(view: string, q: Pick<UseQueryResult, 'data' | 'dataUpdatedAt' | 'isPlaceholderData'>) {
  const mounted = useRef<{ at: number; had: boolean; updatedAt: number } | null>(null)
  if (mounted.current === null) mounted.current = { at: performance.now(), had: q.data !== undefined, updatedAt: q.dataUpdatedAt }
  const done = useRef(false)
  useEffect(() => {
    if (done.current || q.data === undefined || q.isPlaceholderData) return
    done.current = true
    const m = mounted.current!
    if (m.had) {
      // Written before this page loaded: it came back from the persisted cache.
      const persisted = m.updatedAt > 0 && m.updatedAt < performance.timeOrigin
      reportViewTiming({ view, source: persisted ? 'persisted' : 'memory', ms: 0 })
    } else {
      reportViewTiming({ view, source: 'network', ms: performance.now() - m.at })
    }
  }, [view, q.data, q.isPlaceholderData])
}
