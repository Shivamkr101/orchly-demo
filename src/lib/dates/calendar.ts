/**
 * Calendar-day strings for query keys and API params: toDay '2026-09-29', dayRange { start_date,
 * end_date }, rangeKey '2026-09-01..2026-09-29'. Never `toISOString()`, which shifts local midnight
 * to UTC and gives two users (or two cards) different windows and cache keys for the same selection.
 * Servers read `start_date.slice(0, 10)`, so these are accepted everywhere.
 */
import { format } from 'date-fns';

/** Local calendar day of `d` as yyyy-MM-dd. */
export function toDay(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

/** A window as API params, both ends inclusive calendar days. */
export function dayRange(start: Date, end: Date): { start_date: string; end_date: string } {
  return { start_date: toDay(start), end_date: toDay(end) };
}

/** One stable string for a window, for use inside query keys. */
export function rangeKey(start: Date, end: Date): string {
  return `${toDay(start)}..${toDay(end)}`;
}
