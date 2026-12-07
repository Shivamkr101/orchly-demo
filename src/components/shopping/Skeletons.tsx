'use client'

import React from 'react'
import { Card } from '@/components/ui/card'
import { PageBody } from '@/components/ui/page'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

// Skeleton loaders for the shopping tabs, mirroring each tab's real layout while data loads.

function HeaderLines({ title = 'w-40', sub = 'w-56' }: { title?: string; sub?: string }) {
  return (
    <div className="space-y-2">
      <Skeleton className={cn('h-4', title)} />
      <Skeleton className={cn('h-3', sub)} />
    </div>
  )
}

function ChartCard({ height }: { height: string }) {
  return (
    <Card className="space-y-4" padding="md">
      <HeaderLines />
      <Skeleton className={cn('w-full', height)} />
    </Card>
  )
}

const ROW_WIDTHS = ['max-w-40', 'max-w-55', 'max-w-70']

function TableCard({ rows = 6 }: { rows?: number }) {
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-5 pt-4 pb-3"><HeaderLines sub="w-52" /></div>
      <div className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-5 py-3">
            <Skeleton className="size-5" />
            <Skeleton className={cn('h-4 flex-1', ROW_WIDTHS[i % 3])} />
            <Skeleton className="ml-auto h-4 w-12" />
          </div>
        ))}
      </div>
    </Card>
  )
}

/** `footer`: the rankings card, which loads on its own and is shown as soon as it can be. */
export function BrandsTabSkeleton({ footer }: { footer?: React.ReactNode } = {}) {
  return (
    <PageBody className="pt-0">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="overflow-hidden lg:col-span-2">
          <div className="grid grid-cols-3 border-b border-border">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="space-y-2 p-4"><Skeleton className="h-4 w-24" /><Skeleton className="h-7 w-20" /></div>
            ))}
          </div>
          <div className="p-card"><Skeleton className="h-75 w-full" /></div>
        </Card>
        <Card className="overflow-hidden">
          <div className="border-b border-border px-4 pt-4 pb-3"><HeaderLines title="w-36" sub="w-28" /></div>
          <div className="divide-y divide-border">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-2 px-4 py-3"><Skeleton className="size-5" /><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-10" /></div>
            ))}
          </div>
        </Card>
      </div>

      <Card padding="md" className="space-y-4">
        <Skeleton className="h-4 w-44" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="overflow-hidden">
              <Skeleton shape="square" className="aspect-square w-full" />
              <div className="space-y-1.5 p-2.5"><Skeleton className="h-3 w-12" /><Skeleton className="h-3 w-full" /><Skeleton className="h-4 w-16" /></div>
            </Card>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2"><ChartCard height="h-60" /><ChartCard height="h-60" /></div>
      {footer ?? <TableCard rows={5} />}
    </PageBody>
  )
}

export function MerchantsTabSkeleton() {
  return (
    <PageBody className="pt-0">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2"><ChartCard height="h-65" /><TableCard rows={6} /></div>
      <TableCard rows={5} />
    </PageBody>
  )
}

export function ProductsTabSkeleton() {
  return (
    <PageBody className="pt-0">
      <Card className="overflow-hidden">
        <div className="flex flex-col lg:flex-row">
          <div className="flex-1 space-y-4 border-border p-card lg:border-r">
            <div className="flex items-center justify-between"><HeaderLines sub="w-48" /><Skeleton className="h-9 w-20" /></div>
            <Skeleton className="h-80 w-full" />
          </div>
          <div className="shrink-0 border-t border-border lg:w-95 lg:border-t-0">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-2 border-b border-border px-4 py-3"><Skeleton className="size-5" /><Skeleton className="size-7" /><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-10" /></div>
            ))}
          </div>
        </div>
      </Card>
      <TableCard rows={8} />
    </PageBody>
  )
}

export function PromptsTabSkeleton() {
  return (
    <PageBody className="pt-0">
      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 pt-4 pb-3"><HeaderLines title="w-24" sub="w-72" /></div>
        <div className="flex items-center gap-4 border-b border-border px-4 py-2"><Skeleton className="h-3 w-32" /><Skeleton className="ml-auto h-3 w-20" /><Skeleton className="h-3 w-20" /><Skeleton className="h-3 w-24" /><Skeleton className="h-3 w-16" /></div>
        <div className="divide-y divide-border">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3"><Skeleton className="size-4" /><Skeleton className={cn('h-4 flex-1', ROW_WIDTHS[i % 3])} /><Skeleton shape="circle" className="ml-auto size-8" /><Skeleton className="h-4 w-20" /><Skeleton className="h-4 w-12" /><Skeleton className="h-4 w-10" /></div>
          ))}
        </div>
      </Card>
    </PageBody>
  )
}
