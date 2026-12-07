'use client'

import React from 'react'
import { Badge } from '@/components/ui/badge'
import { Delta } from '@/components/ui/delta'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getBrandFavicon } from '@/lib/favicon'
import { cn } from '@/lib/utils'

/** A brand, merchant or product favicon, falling back to the default mark. */
export function Favicon({ name, domain, size = 16, className }: { name: string; domain?: string | null; size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={getBrandFavicon(name, domain || undefined)}
      alt=""
      width={size}
      height={size}
      className={cn('shrink-0 rounded', className)}
      onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }}
    />
  )
}

/** A product image on a subtle tile. Size it with className (default size-7). */
export function ProductImg({ url, alt = '', className }: { url?: string; alt?: string; className?: string }) {
  return (
    <div className={cn('flex size-7 shrink-0 items-center justify-center overflow-hidden rounded bg-subtle', className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} className="size-full object-contain" />
      ) : null}
    </div>
  )
}

export interface RankRow {
  id: string
  rank: number
  name: string
  domain?: string | null
  isOwn?: boolean
  /** Unbranded placeholder rows read quieter. */
  muted?: boolean
  value: string
  change?: number | null
}

/**
 * The ranking table: rank, name with favicon, one value and its change. The own row is filled and
 * tagged. Used by the brand leaderboard and the merchant share ranking.
 */
export function RankingTable({
  rows, nameHeader, valueHeader, ownLabel,
}: {
  rows: RankRow[]
  nameHeader: React.ReactNode
  valueHeader: React.ReactNode
  ownLabel: string
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-12">#</TableHead>
          <TableHead>{nameHeader}</TableHead>
          <TableHead className="text-right">{valueHeader}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id} data-state={r.isOwn ? 'selected' : undefined}>
            <TableCell className="text-center">
              {r.isOwn ? <Badge variant="solid" tone="blue">{r.rank}</Badge> : <span className="text-foreground-secondary">{r.rank}</span>}
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                <Favicon name={r.name} domain={r.domain} size={20} />
                <span className={cn(r.muted && 'italic text-muted-foreground')}>{r.name}</span>
                {r.isOwn && <Badge tone="blue">{ownLabel}</Badge>}
              </div>
            </TableCell>
            <TableCell className="text-right">
              <div className="flex items-center justify-end gap-1.5">
                <span className="tabular-nums">{r.value}</span>
                <Delta value={r.change} suffix="%" decimals={0} />
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

