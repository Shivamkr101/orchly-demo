'use client'

/** Shared cell renderers and formatters for the organic DataTables, so each table is just column defs. */
import React from 'react'
import { Delta } from '@/components/ui/delta'
import { cn } from '@/lib/utils'

export const fmt = (n: number) => (n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + 'M' : n >= 1_000 ? (n / 1_000).toFixed(1) + 'K' : String(Math.round(n)))
export const fmtRev = (n: number) => (n >= 1000 ? (n / 1000).toFixed(1) + 'K' : n.toFixed(0))
export const fmtPct = (n: number) => `${(n * 100).toFixed(2)}%`
export const fmtPos = (n: number) => n.toFixed(1)

export const SOURCE_LOGO = {
  gsc: '/provider-logos/google-search-console-icon.webp',
  ga4: '/provider-logos/google-analytics.webp',
  bing: '/provider-logos/Bing.svg',
} as const

/** Column header with a product mark before the label. */
export function logoHeader(label: string, logo: string) {
  return function LogoHeader() {
    return (
      <span className="inline-flex items-center gap-1.5">
        <img src={logo} alt="" className="size-3.5 shrink-0 object-contain" />
        {label}
      </span>
    )
  }
}

/** Group header over a band of columns from one product, optionally with its mark. */
export function logoGroupHeader(label: string, logo?: string) {
  return function LogoGroupHeader() {
    return (
      <span className="inline-flex items-center gap-1.5 text-xm font-medium text-foreground-secondary">
        {logo && <img src={logo} alt="" className="size-4 shrink-0 object-contain" />}
        {label}
      </span>
    )
  }
}

/**
 * Column header carrying the logo of the product the metric came from. Only worth it on the combined
 * tables, where a Clicks column and a Sessions column sit in the same header row from different sources.
 * DataTable falls back to `meta.label` for the tooltip title when the header is not a plain string.
 */
export const sourceHeader = (label: string, source: keyof typeof SOURCE_LOGO) => logoHeader(label, SOURCE_LOGO[source])

export const sourceGroupHeader = (label: string, source: keyof typeof SOURCE_LOGO) => logoGroupHeader(label, SOURCE_LOGO[source])

/** Percent change as a delta chip. Under 1% in either direction is noise and shows nothing. */
export function TrendBadge({ change }: { change: number | null | undefined }) {
  if (change == null || Math.abs(change) < 1) return null
  return <Delta value={change} suffix="%" decimals={1} />
}

/** The row a metric cell reads by key: each table's row type declares the metric columns. */
type MetricRow = { row: { original: object } }
const field = (row: object, key: string): unknown => (row as Record<string, unknown>)[key]
const changeOf = (row: object, key: string): number | null => {
  const c = field(row, `${key}_change`)
  return typeof c === 'number' ? c : null
}

/** Right-aligned metric value + % change badge (reads `${key}_change` off the row). */
export function trendCell(key: string, format: (v: number) => string) {
  return function TrendCell({ row }: MetricRow) {
    const v = field(row.original, key)
    return (
      <div className="flex items-center justify-end gap-1.5">
        <span className="font-medium text-foreground">{v === null || v === undefined ? '–' : format(Number(v))}</span>
        <TrendBadge change={changeOf(row.original, key)} />
      </div>
    )
  }
}

/** Nullable value (muted dash when absent) + % change badge, for the combined GSC/GA table. */
export function valueTrendCell(key: string, format: (v: number) => string) {
  return function ValueTrendCell({ row }: MetricRow) {
    const v = field(row.original, key)
    const empty = v === null || v === undefined
    return (
      <div className="flex items-center justify-end gap-1.5">
        <span className={cn('font-medium', empty ? 'text-muted-foreground' : 'text-foreground')}>{empty ? '–' : format(Number(v))}</span>
        {!empty && <TrendBadge change={changeOf(row.original, key)} />}
      </div>
    )
  }
}
