/*
 * Number and date formatting for charts: axis ticks, tooltips, value labels and stat values all
 * go through these, so "1.2K", "34.5%" and "#3.2" read the same on every page.
 */
import { format as formatDateFns, parseISO } from 'date-fns'

/**
 * How a value is printed.
 *
 *   number    1,204 (up to 2 decimals)
 *   integer   1,204
 *   compact   1.2K, 3.4M
 *   percent   34.5%   (the value is already 0-100)
 *   position  #3.2    (a rank: lower is better)
 *   decimal   3.2
 *   currency  $1,204.50
 */
export type ValueFormat = 'number' | 'integer' | 'compact' | 'percent' | 'position' | 'decimal' | 'currency'

/** A format name or a function of the value. */
export type Formatter = ValueFormat | ((value: number) => string)

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export function formatValue(v: unknown, fmt: Formatter = 'number'): string {
  if (v === null || v === undefined || v === '') return '–'
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return String(v)
  if (typeof fmt === 'function') return fmt(n)
  switch (fmt) {
    case 'integer': return Math.round(n).toLocaleString('en-US')
    case 'compact': return Math.abs(n) < 1000 ? String(Math.round(n * 10) / 10) : compact.format(n)
    case 'percent': return `${(Math.round(n * 10) / 10).toFixed(1)}%`
    case 'position': return `#${n.toFixed(1)}`
    case 'decimal': return n.toFixed(1)
    case 'currency': return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    default: return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  }
}

/**
 * The same format for an axis tick: shorter, since a tick only has to place the gridline.
 * Counts go compact, percentages drop their decimal, ranks drop the #.
 */
export function formatTick(v: unknown, fmt: Formatter = 'number'): string {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return String(v ?? '')
  if (typeof fmt === 'function') return fmt(n)
  // Small scales keep a decimal, so 0.5 and 1 do not both print as "1".
  const short = Math.abs(n) < 10 ? Math.round(n * 10) / 10 : Math.round(n)
  switch (fmt) {
    case 'percent': return `${short}%`
    case 'position': return String(short)
    case 'decimal': return String(short)
    case 'currency': return `$${compact.format(n)}`
    default: return Math.abs(n) < 1000 ? String(Math.round(n * 100) / 100) : compact.format(n)
  }
}

/** The bucket size of a time series. */
export type Grain = 'daily' | 'weekly' | 'monthly'

export const GRAIN_OPTIONS: { value: Grain; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
]

const toDate = (d: string | number | Date): Date | null => {
  if (d instanceof Date) return d
  const out = typeof d === 'number' ? new Date(d) : /^\d{4}-\d{2}-\d{2}/.test(d) ? parseISO(d) : new Date(d)
  return Number.isNaN(out.getTime()) ? null : out
}

/**
 * A date as an axis label for its grain: "Mar 04" for a day or a week start, "Mar 2026" for a
 * month. Anything that is not a date comes back unchanged, so a pre-formatted label passes through.
 */
export function formatDate(d: string | number | Date, grain: Grain = 'daily'): string {
  const date = toDate(d)
  if (!date) return String(d)
  return formatDateFns(date, grain === 'monthly' ? 'MMM yyyy' : 'MMM dd')
}

/** The long form for a tooltip heading: "Mar 04, 2026", "Week of Mar 02", "March 2026". */
export function formatDateLong(d: string | number | Date, grain: Grain = 'daily'): string {
  const date = toDate(d)
  if (!date) return String(d)
  if (grain === 'monthly') return formatDateFns(date, 'MMMM yyyy')
  if (grain === 'weekly') return `Week of ${formatDateFns(date, 'MMM dd')}`
  return formatDateFns(date, 'MMM dd, yyyy')
}

/**
 * Rounds an axis ceiling up to 1, 2, 2.5 or 5 times a power of ten (84 -> 100, 43 -> 50), for use as
 * a domain end: recharts 3 draws the exact domain end as a tick, so a raw dataMax shows a stray "84%".
 */
export function niceMax(dataMax: number): number {
  if (!Number.isFinite(dataMax) || dataMax <= 0) return 1
  const pow = 10 ** Math.floor(Math.log10(dataMax))
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (dataMax <= step * pow) return step * pow
  }
  return 10 * pow
}
