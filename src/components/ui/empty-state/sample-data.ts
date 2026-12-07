import { utcDay } from '@/lib/dates/utc'
/*
 * Numbers for a locked page's preview.
 *
 * A locked feature shows its own layout filled with sample figures so the reader sees the shape of
 * what they would get. Those figures must never move: a preview that reshuffles on every render
 * reads as live data, which is exactly the wrong impression, and it makes the page flicker. So this
 * is a small deterministic generator, seeded by a string, not Math.random.
 *
 * Nothing here is ever shown as a real metric. It only ever sits behind a FeatureLock.
 */

/** A stable 0..1 pseudo-random stream from a string seed (mulberry32 over a cheap string hash). */
function stream(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `days` dated buckets ending today, each key given a gently rising, wobbling series. */
export function sampleSeries<K extends string>(
  seed: string,
  days: number,
  keys: Record<K, { base: number; growth?: number; noise?: number }>,
): (Record<K, number> & { date: string })[] {
  const rand = stream(seed)
  const end = new Date()
  end.setHours(0, 0, 0, 0)
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(end)
    d.setDate(end.getDate() - (days - 1 - i))
    const row: Record<string, number | string> = { date: utcDay(d) }
    for (const key of Object.keys(keys) as K[]) {
      const { base, growth = 0.45, noise = 0.3 } = keys[key]
      const trend = base * (1 + (growth * i) / Math.max(days - 1, 1))
      row[key] = Math.max(0, Math.round(trend * (1 - noise / 2 + rand() * noise)))
    }
    return row as Record<K, number> & { date: string }
  })
}

/** A descending set of whole numbers that sum to roughly `total`, for a ranked list or a donut. */
export function sampleShares(seed: string, count: number, total: number): number[] {
  const rand = stream(seed)
  const weights = Array.from({ length: count }, (_, i) => (count - i) * (0.75 + rand() * 0.5))
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map((w) => Math.max(1, Math.round((w / sum) * total)))
}
