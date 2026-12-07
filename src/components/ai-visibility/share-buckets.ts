import { format, parseISO, startOfWeek, startOfMonth } from 'date-fns'
import type { Grain } from '@/components/ui/charts/format'

/** A day's citation share, with the counts it came from so coarser grains can be re-derived. */
export interface SharePoint { date: string; share: number; cited?: number; total?: number }

/**
 * Daily share points as a chart series at the grain: a week (Monday start) or month sums cited and
 * total and re-derives the share, rather than averaging the daily percentages.
 */
export function bucketShare(series: SharePoint[], grain: Grain): { date: string; share: number }[] {
  if (grain === 'daily') return series.map((p) => ({ date: p.date, share: p.share }))
  const m = new Map<string, { cited: number; total: number }>()
  for (const p of series) {
    let key = p.date
    try {
      key = grain === 'weekly'
        ? format(startOfWeek(parseISO(p.date), { weekStartsOn: 1 }), 'yyyy-MM-dd')
        : format(startOfMonth(parseISO(p.date)), 'yyyy-MM-01')
    } catch {
      // An unparseable date keeps its own bucket.
    }
    const e = m.get(key) ?? { cited: 0, total: 0 }
    e.cited += p.cited || 0
    e.total += p.total || 0
    m.set(key, e)
  }
  return [...m.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, v]) => ({ date, share: v.total ? Math.round((v.cited / v.total) * 1000) / 10 : 0 }))
}
