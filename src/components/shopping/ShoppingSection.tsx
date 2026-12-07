'use client'

import React from 'react'
import dynamic from 'next/dynamic'
import { usePageLayout } from '@/contexts/LayoutContext'
import { FeatureGate } from '@/components/billing/FeatureGate'
import { SetupGate } from '@/components/setup/SetupGate'
import { RouteSkeleton } from '@/components/ui/route-skeleton'
import { useFeatureAccess } from '@/hooks/useFeatureAccess'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { ShoppingHeader } from './ShoppingHeader'
import { ShoppingToolbar, useShoppingFilters } from './ShoppingToolbar'
import { ShoppingSetup } from './setup/ShoppingSetup'
import { CatalogButton } from './products/CatalogButton'
import { BrandsTabSkeleton, MerchantsTabSkeleton, ProductsTabSkeleton, PromptsTabSkeleton } from './Skeletons'
import { loadTab, useShoppingTab } from './shopping-tabs'
import type { ShoppingTab } from '@/lib/shopping/view'

// Every tab ships only its own code; the tab bar starts a tab's chunk on hover.
const BrandsTab = dynamic(() => loadTab.brands().then((m) => m.BrandsTab), { ssr: false, loading: () => <BrandsTabSkeleton /> })
const MerchantsTab = dynamic(() => loadTab.merchants().then((m) => m.MerchantsTab), { ssr: false, loading: () => <MerchantsTabSkeleton /> })
const ProductsView = dynamic(() => loadTab.products().then((m) => m.ProductsView), { ssr: false, loading: () => <ProductsTabSkeleton /> })
const PromptsTab = dynamic(() => loadTab.prompts().then((m) => m.PromptsTab), { ssr: false, loading: () => <PromptsTabSkeleton /> })
// The backdrop behind the plan and setup gates: only a locked or new workspace ever loads it.
const ShoppingTabPreview = dynamic(() => import('./setup/ShoppingPreviews').then((m) => m.ShoppingTabPreview), { ssr: false, loading: () => <RouteSkeleton variant="page" /> })

const TAB_SKELETON: Record<ShoppingTab, () => React.ReactElement> = {
  brands: BrandsTabSkeleton, merchants: MerchantsTabSkeleton, products: ProductsTabSkeleton, prompts: PromptsTabSkeleton,
}

/**
 * The Shopping section, mounted once by shopping/layout.tsx: the tab bar, the plan gate, the filter
 * toolbar and the setup gate. A tab switch (history.pushState) swaps only the tab body below them, so
 * none of these remount, re-check the plan or lose their state.
 */
export function ShoppingSection() {
  // ShoppingHeader is always passed (stable node) and reads the tab and the plan itself.
  usePageLayout({ activeTab: 'shopping', secondHeader: <ShoppingHeader />, noTopPadding: true })
  const tab = useShoppingTab()
  const { loading, allowed } = useFeatureAccess('shopping')
  if (loading) return <RouteSkeleton variant="page" />
  if (!allowed) return <FeatureGate feature="shopping" preview={<ShoppingTabPreview tab={tab} />} />
  return <ShoppingBody tab={tab} />
}

function ShoppingBody({ tab }: { tab: ShoppingTab }) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const filters = useShoppingFilters()
  // Filters mean nothing over the setup card, so they appear with the data.
  const { ready } = useSetupStatus('shopping')
  const Skeleton = TAB_SKELETON[tab]

  return (
    <div className="h-full flex flex-col overflow-auto">
      {/* The Prompts tab scopes topics with the rail beside its table; only Brands charts over time. */}
      {ready && (
        <ShoppingToolbar
          topics={tab !== 'prompts'}
          grain={tab === 'brands'}
          actions={tab === 'products' && workspaceId ? <CatalogButton workspaceId={workspaceId} /> : undefined}
        />
      )}
      <div className="flex-1 min-w-0">
        {/* Every tab waits on the same setup; the backdrop is the tab that was opened. */}
        <SetupGate feature="shopping" preview={<ShoppingTabPreview tab={tab} />} setup={(api) => <ShoppingSetup {...api} />}>
          <React.Suspense fallback={<Skeleton />}>
            {tab === 'brands' && <BrandsTab filters={filters} />}
            {tab === 'merchants' && <MerchantsTab filters={filters} />}
            {tab === 'products' && <ProductsView filters={filters} />}
            {tab === 'prompts' && <PromptsTab filters={filters} />}
          </React.Suspense>
        </SetupGate>
      </div>
    </div>
  )
}
