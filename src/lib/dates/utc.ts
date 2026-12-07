/**
 * UTC calendar days, the day key the server stores and queries by: Postgres dates, Tinybird
 * partitions, Search Console and GA4 report days. Pickers and query keys use the person's local day
 * instead (calendar.ts).
 */

const DAY_MS = 86_400_000;

/** The UTC day of a moment as yyyy-MM-dd. Now when no moment is given. */
export function utcDay(at: Date | number | string = Date.now()): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** The UTC day `n` days before `from` (now by default). */
export function utcDaysAgo(n: number, from: Date | number = Date.now()): string {
  return utcDay(+new Date(from) - n * DAY_MS);
}
