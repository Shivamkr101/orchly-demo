// Small display helpers shared across shopping widgets.

export function fmtPct(v?: number | null, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return '-'
  // callers pass percent values (0-100), not ratios
  return `${v.toFixed(digits)}%`
}

export function fmtNum(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '-'
  return new Intl.NumberFormat().format(Math.round(v))
}

export function fmtPrice(v?: number | null, currency = 'USD'): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '-'
  try {
    // narrowSymbol: "$429" and "€31.90" whatever the browser's region (not "US$429").
    return new Intl.NumberFormat('en', { style: 'currency', currency: currency || 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2 }).format(v)
  } catch {
    return `${v.toFixed(2)} ${currency}`.trim()
  }
}

/** "€31.90" or "€31.90 - €34.90" when variants differ. */
export function fmtPriceRange(min?: number | null, max?: number | null, currency = 'USD'): string {
  if (!min || min <= 0) return '-'
  return max && max > min ? `${fmtPrice(min, currency)} - ${fmtPrice(max, currency)}` : fmtPrice(min, currency)
}

export function fmtPosition(v?: number | null, prefix = ''): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '-'
  return `${prefix}${v.toFixed(1)}`
}
