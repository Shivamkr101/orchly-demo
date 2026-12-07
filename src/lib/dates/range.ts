/**
 * Resolve a date range for analytics tools. Defensive: if the model omits or passes
 * an invalid date, fall back to a recent window (default last 30 days, ending today).
 * The system prompt also gives the agent today's date, but this guards against slips
 * that would otherwise query an empty period.
 */
import { utcDay } from '@/lib/dates/utc'
const isValidDate = (s?: string): boolean => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function resolveDateRange(from?: string, to?: string, days = 30): { date_from: string; date_to: string } {
  const today = new Date();
  const date_to = isValidDate(to) ? (to as string) : utcDay(today);
  const date_from = isValidDate(from)
    ? (from as string)
    : utcDay(today.getTime() - days * 24 * 60 * 60 * 1000);
  return { date_from, date_to };
}
