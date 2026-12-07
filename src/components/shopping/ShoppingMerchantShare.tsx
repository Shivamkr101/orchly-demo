'use client'
import { ChartBarIcon, ChartPieIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { ShareChart, type Entity } from '@/components/ui/charts/entity-charts'
import { EmptyState } from '@/components/ui/empty-state'
import { SegmentedControl } from '@/components/ui/segmented'
import { getBrandFavicon } from '@/lib/favicon'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'

// Merchant Share: donut or bars, the top eight merchants and an Others bucket. value = merchant_share %.

interface Merchant { merchant_id: string; name: string; domain?: string | null; isOwn?: boolean; merchant_share: number }

export function ShoppingMerchantShare({ data }: { data: Merchant[] }) {
  const [viewType, setViewType] = useState<'donut' | 'bar'>('bar')

  const items = useMemo<Entity[]>(() => {
    const sorted = [...(data || [])].filter((m) => Number.isFinite(m.merchant_share)).sort((a, b) => b.merchant_share - a.merchant_share)
    const othersValue = sorted.slice(8).reduce((s, m) => s + m.merchant_share, 0)
    const out: Entity[] = sorted.slice(0, 8).map((m) => ({
      id: m.merchant_id, name: m.name, icon: getBrandFavicon(m.name, m.domain || undefined), isOwn: !!m.isOwn,
      value: Math.max(0, m.merchant_share),
    }))
    if (othersValue > 0) out.push({ id: 'others', name: 'Others', icon: null, isOther: true, value: othersValue })
    return out
  }, [data])

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader
        actions={
          <SegmentedControl
            size="sm"
            value={viewType}
            onChange={setViewType}
            options={[
              { value: 'donut', icon: ChartPieIcon, title: 'Donut chart' },
              { value: 'bar', icon: ChartBarIcon, title: 'Bar chart' },
            ]}
          />
        }
      >
        <CardTitle info="The share of all checkout options that each merchant accounts for across shopping responses.">Merchant Share</CardTitle>
        <CardDescription>Share of all checkout options by merchant</CardDescription>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 items-center">
        {items.length === 0 ? (
          <EmptyState variant="section" art="pie" className="w-full" title="No merchant data yet" />
        ) : (
          <ShareChart items={items} view={viewType} ownLabel="Owned" className={viewType === 'bar' ? 'h-full min-h-70' : undefined} />
        )}
      </CardContent>
    </Card>
  )
}
