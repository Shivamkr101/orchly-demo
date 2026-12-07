'use client'

import React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { Favicon } from './Widgets'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'
import { EmptyState } from '@/components/ui/empty-state'

// Brand Share by Merchant: heatmap matrix (merchants x top brands), cells shaded by share intensity.
// Reads where each brand is strong vs weak across merchants; the owned brand's column is highlighted.
// data: [{ merchant_id, name, domain, isOwn, merchant_total, brands: [{ name, domain, isOwn, brand_share_in_merchant }] }]

interface BrandSeg { brand_id?: string; name: string; domain?: string | null; isOwn?: boolean; brand_share_in_merchant: number }
interface Merchant { merchant_id: string; name: string; domain?: string | null; isOwn?: boolean; merchant_total: number; brands: BrandSeg[] }

/** The card's own header, so the empty card and the full one are the same card. */
function Header() {
  return (
    <CardHeader divided>
      <CardTitle info={<InfoTip title="Brand Share by Merchant" formula="A brand's checkout options at a merchant ÷ all checkout options at that merchant">Where each brand is strong or weak across the merchants shopping answers link to. A dark cell is a merchant that brand owns.</InfoTip>}>Brand Share by Merchant</CardTitle>
      <CardDescription>Where each brand is strong vs weak across merchants</CardDescription>
    </CardHeader>
  )
}

/** `onShowMore` (when more merchants exist) adds a row of merchants below the table. */
export function ShoppingBrandShareByMerchant({ merchants, maxBrands = 6, onShowMore, loadingMore = false }: { merchants: Merchant[]; maxBrands?: number; onShowMore?: () => void; loadingMore?: boolean }) {
  // Nothing to plot: keep the card in the page rather than leaving a hole under the grid above it.
  if (!merchants?.length) {
    return (
      <Card className="flex flex-col overflow-hidden">
        <Header />
        <EmptyState
          variant="section"
          art="table"
          title="No merchant breakdown yet"
        />
      </Card>
    )
  }

  // top brands across all merchants (by summed share). Keyed by id: two brands that share a display
  // name must stay two columns, and one cell must not overwrite another.
  const key = (b: BrandSeg) => b.brand_id || b.name
  const totals = new Map<string, { name: string; share: number; domain?: string | null; isOwn?: boolean }>()
  for (const m of merchants) for (const b of m.brands) {
    const t = totals.get(key(b)) || { name: b.name, share: 0, domain: b.domain, isOwn: b.isOwn }
    t.share += b.brand_share_in_merchant
    totals.set(key(b), t)
  }
  const cols = [...totals.entries()].sort((a, b) => b[1].share - a[1].share).slice(0, maxBrands)
    .map(([id, t]) => ({ id, name: t.name, domain: t.domain, isOwn: t.isOwn }))

  const lookup = new Map<string, Map<string, number>>()
  for (const m of merchants) {
    const inner = new Map<string, number>()
    for (const b of m.brands) inner.set(key(b), (inner.get(key(b)) ?? 0) + b.brand_share_in_merchant)
    lookup.set(m.merchant_id, inner)
  }
  const maxShare = Math.max(1, ...merchants.flatMap((m) => m.brands.map((b) => b.brand_share_in_merchant)))
  // Heat: the first chart colour mixed in by share, text flipping to white once the fill is dark.
  const cell = (share: number): React.CSSProperties => {
    if (!share) return { color: 'var(--muted-foreground)' }
    const a = Math.min(0.9, 0.12 + (share / maxShare) * 0.78)
    return {
      background: `color-mix(in srgb, var(--chart-1) ${Math.round(a * 100)}%, transparent)`,
      color: a > 0.5 ? 'var(--primary-foreground)' : 'var(--foreground)',
    }
  }

  return (
    <Card className="flex flex-col overflow-hidden">
      <Header />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-42.5">Merchant</TableHead>
            {cols.map((c) => (
              <TableHead key={c.id} className="text-center">
                <div className="flex flex-col items-center gap-1 py-1">
                  <Favicon name={c.name} domain={c.domain} />
                  <span className={cn(c.isOwn && 'font-semibold text-foreground')}>{c.name}</span>
                </div>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {merchants.map((m) => (
            <TableRow key={m.merchant_id}>
              <TableCell>
                <div className="flex items-center gap-2">
                  <Favicon name={m.name} domain={m.domain} size={18} />
                  <span>{m.name}</span>
                  {m.isOwn && <Badge tone="blue">Owned</Badge>}
                </div>
              </TableCell>
              {cols.map((c) => {
                const share = lookup.get(m.merchant_id)?.get(c.id) || 0
                return (
                  // The fill is the data here (a heatmap), so it rides on the cell.
                  <TableCell key={c.id} className="text-center" style={cell(share)}>
                    <span className="tabular-nums">{share ? `${share.toFixed(0)}%` : '-'}</span>
                  </TableCell>
                )
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {onShowMore && (
        <div className="border-t border-border px-4 py-2">
          <Button variant="ghost" size="sm" onClick={onShowMore} disabled={loadingMore}>Show more merchants</Button>
        </div>
      )}
    </Card>
  )
}
