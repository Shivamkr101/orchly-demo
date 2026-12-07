'use client'

import React from 'react'
import { DataTable } from '@/components/ui/data-table'
import { PageBody } from '@/components/ui/page'
import { useSample } from '@/lib/edition/sample'
import type { ProductRow } from '@/lib/shopping/products/api'
import type { CatalogOverview } from '@/lib/shopping/catalog/read'
import { BrandsView } from '../tabs/BrandsTab'
import { MerchantsView } from '../tabs/MerchantsTab'
import { ShoppingPromptsTable } from '../ShoppingPromptsTable'
import { CategoryRail, useProductColumns } from '../products/ProductsView'
import { BrandsTabSkeleton, MerchantsTabSkeleton, ProductsTabSkeleton, PromptsTabSkeleton } from '../Skeletons'

type BrandsSample = React.ComponentProps<typeof BrandsView>['data'] & {
  merchantShare: React.ComponentProps<typeof MerchantsView>['share']
  brandShareByMerchant: React.ComponentProps<typeof MerchantsView>['byMerchant']
}

/*
 * What sits behind the Shopping setup card: the tab being opened, drawn with its own components on
 * sample answers, so the reader sees exactly the view they are about to fill (docs/platform/ui-conventions.md).
 * Without sample answers (the community edition) it is the tab's skeleton. SetupGate renders it inert.
 */
export function ShoppingTabPreview({ tab }: { tab: string }) {
  if (tab === 'products') return <ProductsPreview />
  if (tab === 'prompts') return <PromptsPreview />
  return <BrandsPreview merchants={tab === 'merchants'} />
}

function BrandsPreview({ merchants }: { merchants: boolean }) {
  const view = useSample<BrandsSample>('shopping.brandsView')
  if (merchants) return view ? <MerchantsView share={view.merchantShare} byMerchant={view.brandShareByMerchant} /> : <MerchantsTabSkeleton />
  return view ? <BrandsView data={view} /> : <BrandsTabSkeleton />
}

function PromptsPreview() {
  const prompts = useSample<React.ComponentProps<typeof ShoppingPromptsTable>['data']>('shopping.previewPrompts')
  if (!prompts) return <PromptsTabSkeleton />
  return (
    <div className="px-gutter pt-4">
      <ShoppingPromptsTable data={prompts} loading={false} groupBy="prompt" onGroupByChange={() => {}} />
    </div>
  )
}

function ProductsPreview() {
  const columns = useProductColumns('catalog')
  const rows = useSample<ProductRow[]>('shopping.previewProducts')
  const catalog = useSample<Pick<CatalogOverview, 'categories' | 'productCount'>>('shopping.previewCatalog')
  if (!rows || !catalog) return <ProductsTabSkeleton />
  return (
    <div className="flex">
      <CategoryRail categories={catalog.categories} total={catalog.productCount} selected={null} onSelect={() => {}} />
      <PageBody className="min-w-0 flex-1">
        <DataTable<ProductRow> columns={columns} rows={rows} getRowId={(r) => r.product_id} pagination={false} enableReorder={false} enableHideColumns={false} rowHeight={60} />
      </PageBody>
    </div>
  )
}
