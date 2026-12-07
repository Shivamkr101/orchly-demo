/** How the page drawer, and the parts paid features add to it, write numbers and dates. */
import type { MetricDef } from '@/lib/pages/fields'

export const n0 = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 })
const compact = (v: number) => (Math.abs(v) >= 100_000 ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : n0(v))

export function fmt(m: MetricDef, v: number | null | undefined): string {
  if (v == null) return '–'
  if (m.format === 'percent') return `${v.toFixed(1)}%`
  if (m.format === 'position') return v.toFixed(1)
  if (m.format === 'decimal') return Number.isInteger(v) ? compact(v) : v.toFixed(1)
  return compact(v)
}

export const pct = (cur: number, prev: number) => (prev ? ((cur - prev) / prev) * 100 : null)

/** Tinybird writes "2026-01-02 03:04:05" in UTC; Postgres writes ISO. */
const parseDate = (d: string) => (d.includes('T') ? d : `${d.replace(' ', 'T')}Z`)

export const dateLabel = (d: string | null | undefined) => (d ? new Date(parseDate(d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '–')

export function ago(d: string | null | undefined): string {
  if (!d) return 'Unknown'
  const days = Math.floor((Date.now() - Date.parse(parseDate(d))) / 86_400_000)
  if (days < 1) return 'Today'
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`
  if (days < 365) return `${Math.floor(days / 30)} month${days < 60 ? '' : 's'} ago`
  return `${Math.floor(days / 365)} year${days < 730 ? '' : 's'} ago`
}
