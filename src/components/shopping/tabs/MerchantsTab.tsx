'use client'

import React, { useState } from 'react'
import { EmptyState } from '@/components/ui/empty-state'
import { PageBody } from '@/components/ui/page'
import { useShoppingMerchants, isRefreshing, useViewTiming, DEFAULT_MERCHANT_LIMIT, type ShoppingFilters } from '@/hooks/useShoppingData'
import { cn } from '@/lib/utils'
import { fmtPct } from '../format'
import { RankingTable } from '../Widgets'
import { ShoppingMerchantShare } from '../ShoppingMerchantShare'
import { ShoppingBrandShareByMerchant } from '../ShoppingBrandShareByMerchant'
import { ShoppingWaitingState } from '../ShoppingEmptyState'
import { MerchantsTabSkeleton } from '../Skeletons'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'

export function MerchantsTab({ filters }: { filters: ShoppingFilters }) {
  const [merchantLimit, setMerchantLimit] = useState(DEFAULT_MERCHANT_LIMIT)
  const q = useShoppingMerchants(filters, merchantLimit)
  useViewTiming('shopping-merchants', q)
  const { data, isLoading } = q

  if (isLoading && !data) return <MerchantsTabSkeleton />
  if (!data) return <ShoppingWaitingState />

  return (
    <MerchantsView
      share={data.merchantShare || []}
      byMerchant={data.brandShareByMerchant || []}
      refreshing={isRefreshing(q)}
      onShowMore={data.hasMoreMerchants ? () => setMerchantLimit((n) => n + MERCHANT_STEP) : undefined}
    />
  )
}

const MERCHANT_STEP = 20

type MerchantShareRow = React.ComponentProps<typeof ShoppingMerchantShare>['data'][number] & { change?: number | null }
type MerchantBrandShares = React.ComponentProps<typeof ShoppingBrandShareByMerchant>['merchants']

/** The Merchants tab's layout, from its data. Also the tab's setup preview, on sample answers. */
export function MerchantsView({ share, byMerchant, refreshing = false, onShowMore }: { share: MerchantShareRow[]; byMerchant: MerchantBrandShares; refreshing?: boolean; onShowMore?: () => void }) {
  return (
    <PageBody className={cn('pt-0 transition-opacity', refreshing && 'opacity-60')} aria-busy={refreshing}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ShoppingMerchantShare data={share} />

        <Card className="flex flex-col overflow-hidden h-full">
          <CardHeader divided>
            <CardTitle info={<InfoTip title="Share Ranking" formula="A merchant's checkout options ÷ all checkout options">Merchants ranked by the share of checkout options they account for across shopping responses.</InfoTip>}>Share Ranking</CardTitle>
            <CardDescription>Merchants by share of checkout options</CardDescription>
          </CardHeader>
          {share.length === 0 ? (
            <EmptyState variant="section" art="bag" title="No merchants yet" />
          ) : (
            <div className="max-h-105 overflow-auto">
              <RankingTable
                nameHeader="Merchant"
                valueHeader="Share"
                ownLabel="Owned"
                rows={share.map((m, i) => ({
                  id: m.merchant_id,
                  rank: i + 1,
                  name: m.name,
                  domain: m.domain,
                  isOwn: m.isOwn,
                  value: fmtPct(m.merchant_share),
                  change: m.change,
                }))}
              />
            </div>
          )}
        </Card>
      </div>

      <ShoppingBrandShareByMerchant merchants={byMerchant} onShowMore={onShowMore} loadingMore={refreshing} />
    </PageBody>
  )
}
