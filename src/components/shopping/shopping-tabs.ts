'use client'

import { useCallback } from 'react'
import { useParams, usePathname } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { tabFromPath, type ShoppingTab } from '@/lib/shopping/view'
import { useShoppingFilters } from './ShoppingToolbar'
import {
  useShoppingRequest, shoppingBrandsQuery, shoppingSeriesQuery, shoppingMerchantsQuery, shoppingPromptsQuery,
  shoppingProductsQuery, shoppingCatalogQuery, rememberedScope,
  DEFAULT_MERCHANT_LIMIT, DEFAULT_PRODUCT_SORT, DEFAULT_PRODUCT_PAGE_SIZE,
} from '@/hooks/useShoppingData'


/** Each tab's code, loaded on demand (and on hover, by the tab bar). */
export const loadTab = {
  brands: () => import('./tabs/BrandsTab'),
  merchants: () => import('./tabs/MerchantsTab'),
  products: () => import('./products/ProductsView'),
  prompts: () => import('./tabs/PromptsTab'),
} satisfies Record<ShoppingTab, () => Promise<unknown>>

/**
 * The active tab, from the URL. The pathname (not the route param) because a tab switch is a
 * history.pushState: the section layout stays mounted and only the tab body changes.
 */
export function useShoppingTab(): ShoppingTab {
  return tabFromPath(usePathname())
}

/** Switch tab without a server round trip or a remount; Back and Forward still work. */
export function useSelectShoppingTab() {
  const { workspaceSlug } = useParams() as { workspaceSlug: string }
  return useCallback((tab: string) => {
    window.history.pushState(null, '', `/${workspaceSlug}/shopping/${tab}`)
  }, [workspaceSlug])
}

/** Pointing at a tab starts its code and its first reads, so the click lands on data. */
export function useWarmShoppingTab() {
  const qc = useQueryClient()
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const filters = useShoppingFilters()
  const { sampleMode, params } = useShoppingRequest(filters)
  const { params: promptParams } = useShoppingRequest(filters, { topics: false })
  return useCallback((tab: ShoppingTab) => {
    void loadTab[tab]()
    if (!sampleMode && !workspaceId) return
    if (tab === 'brands') {
      void qc.prefetchQuery(shoppingBrandsQuery(params, sampleMode))
      void qc.prefetchQuery(shoppingSeriesQuery(params, filters.granularity || 'day', sampleMode))
    } else if (tab === 'merchants') {
      void qc.prefetchQuery(shoppingMerchantsQuery(params, DEFAULT_MERCHANT_LIMIT, sampleMode))
    } else if (tab === 'products') {
      void qc.prefetchQuery(shoppingCatalogQuery(workspaceId, sampleMode))
      void qc.prefetchQuery(shoppingProductsQuery(params, {
        scope: rememberedScope(workspaceId), categoryIds: [], search: '', sort: DEFAULT_PRODUCT_SORT, page: 0, pageSize: DEFAULT_PRODUCT_PAGE_SIZE,
      }, sampleMode))
    } else {
      void qc.prefetchQuery(shoppingPromptsQuery(promptParams, sampleMode))
    }
  }, [qc, workspaceId, sampleMode, params, promptParams, filters.granularity])
}
