/**
 * Shared metric registry for the Organic dashboard (GSC + GA4). The chart's metric-picker and the
 * combined table both read this. `platform` says which source owns the metric; visibleMetrics() filters by
 * the selected platform ('gsc' | 'ga4' | 'both').
 */
export type Platform = 'gsc' | 'ga4' | 'both' | 'bing'
export type MetricKey =
  | 'clicks' | 'impressions' | 'ctr' | 'position'              // GSC
  | 'sessions' | 'users' | 'views' | 'conversions' | 'revenue' // GA4

export interface MetricDef {
  key: MetricKey
  label: string
  platform: 'gsc' | 'ga'
  kind: 'int' | 'pct' | 'decimal' | 'money'
  reversed?: boolean // lower is better (position), so the axis is reversed
}

const METRICS: MetricDef[] = [
  { key: 'clicks', label: 'Clicks', platform: 'gsc', kind: 'int' },
  { key: 'impressions', label: 'Impressions', platform: 'gsc', kind: 'int' },
  { key: 'ctr', label: 'CTR', platform: 'gsc', kind: 'pct' },
  { key: 'position', label: 'Position', platform: 'gsc', kind: 'decimal', reversed: true },
  { key: 'sessions', label: 'Sessions', platform: 'ga', kind: 'int' },
  { key: 'users', label: 'Users', platform: 'ga', kind: 'int' },
  { key: 'views', label: 'Views', platform: 'ga', kind: 'int' },
  { key: 'conversions', label: 'Conversions', platform: 'ga', kind: 'int' },
  { key: 'revenue', label: 'Revenue', platform: 'ga', kind: 'money' },
]

/**
 * Which product a metric was reported by, for the logo on the metric cards. The search metrics come
 * from Bing Webmaster Tools rather than Search Console when Bing is the selected platform, so this
 * takes the platform too instead of reading def.platform alone.
 */
export function metricSource(def: MetricDef, platform: Platform): { label: string; logo: string } {
  if (def.platform === 'ga') return { label: 'Google Analytics', logo: '/provider-logos/google-analytics.webp' }
  if (platform === 'bing') return { label: 'Bing Webmaster Tools', logo: '/provider-logos/Bing.svg' }
  return { label: 'Google Search Console', logo: '/provider-logos/google-search-console-icon.webp' }
}

export function visibleMetrics(platform: Platform): MetricDef[] {
  // Bing exposes the same metric set as GSC (clicks / impressions / ctr / position).
  if (platform === 'gsc' || platform === 'bing') return METRICS.filter((m) => m.platform === 'gsc')
  if (platform === 'ga4') return METRICS.filter((m) => m.platform === 'ga')
  return METRICS
}

/** Default metrics plotted on the chart for a platform. */
export function defaultSelected(platform: Platform): MetricKey[] {
  if (platform === 'gsc' || platform === 'bing') return ['clicks', 'impressions']
  if (platform === 'ga4') return ['sessions', 'users']
  return ['clicks', 'sessions']
}

export function fmtMetric(def: MetricDef, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–'
  if (def.kind === 'pct') return `${(v * 100).toFixed(2)}%`
  if (def.kind === 'decimal') return v.toFixed(1)
  if (def.kind === 'money') return v >= 1000 ? `${(v / 1000).toFixed(1)}K` : v.toFixed(0)
  return v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}K` : String(Math.round(v))
}

/** Value as plotted on the chart (CTR scaled to %). */
export function chartValue(def: MetricDef, v: number | null | undefined): number | null {
  if (v === null || v === undefined) return null
  return def.kind === 'pct' ? v * 100 : v
}
