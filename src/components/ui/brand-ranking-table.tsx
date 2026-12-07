'use client'

import React from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { Delta } from '@/components/ui/delta'
import { Skeleton } from '@/components/ui/skeleton'
import { getBrandFavicon } from '@/lib/favicon'
import { cn } from '@/lib/utils'

/*
 * Brands ranked within each row: Row | #1 | #2 | #3 ... where each cell is the brand's favicon, its
 * figure and its change. One table for every "who wins where" view (AI visibility by topic, platform
 * or prompt; shopping by topic), so they read the same. The caller decides the order and formats the
 * figure; this only lays it out. The own brand is ringed.
 */

interface RankedBrand {
  key: string
  name: string
  domain?: string | null
  isOwn?: boolean
  /** The figure, already formatted ("42.5%", "#1.3", "68"). */
  value: string
  /** Change against the previous period, in %. Positive always means better. */
  change?: number | null
}

export interface RankedRow {
  id: string
  label: React.ReactNode
  brands: RankedBrand[]
}

function Favicon({ b }: { b: RankedBrand }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('inline-flex shrink-0 rounded', b.isOwn && 'ring-2 ring-owner-brand')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={getBrandFavicon(b.name, b.domain || undefined)}
            alt=""
            width={20}
            height={20}
            className="shrink-0 rounded"
            onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>{b.name}{b.isOwn ? ' (You)' : ''}</TooltipContent>
    </Tooltip>
  )
}

function Cell({ b }: { b?: RankedBrand }) {
  if (!b) return <span className="text-muted-foreground">-</span>
  return (
    <div className="flex items-center gap-2">
      <Favicon b={b} />
      <span className="tabular-nums">{b.value}</span>
      <Delta value={b.change} suffix="%" decimals={0} />
    </div>
  )
}

export function BrandRankingTable({
  rowHeader,
  rows,
  maxRanks = 10,
  loading = false,
  loadingRows = 5,
}: {
  rowHeader: string
  rows: RankedRow[]
  maxRanks?: number
  loading?: boolean
  loadingRows?: number
}) {
  // As many rank columns as the fullest row needs, capped.
  const cols = loading ? 5 : Math.min(maxRanks, Math.max(1, ...rows.map((r) => r.brands.length)))
  const rankCols = Array.from({ length: cols }, (_, i) => i)

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="min-w-60">{rowHeader}</TableHead>
          {rankCols.map((i) => (
            <TableHead key={i} className="min-w-37.5">#{i + 1}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading
          ? Array.from({ length: loadingRows }, (_, r) => (
              <TableRow key={r}>
                <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                {rankCols.map((i) => (
                  <TableCell key={i}>
                    <div className="flex items-center gap-2">
                      <Skeleton className="size-5 rounded" />
                      <Skeleton className="h-4 w-12" />
                    </div>
                  </TableCell>
                ))}
              </TableRow>
            ))
          : rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.label}</TableCell>
                {rankCols.map((i) => (
                  <TableCell key={i}><Cell b={r.brands[i]} /></TableCell>
                ))}
              </TableRow>
            ))}
      </TableBody>
    </Table>
  )
}
