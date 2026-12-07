/**
 * AI Traffic date windows: the current period the picker chose, and the same number of days right
 * before it for the % change. All calendar-day strings (yyyy-MM-dd), computed in UTC so the server
 * never shifts a day by its own timezone.
 */
import { utcDay } from '@/lib/dates/utc'

const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface TrafficWindow {
  date_from: string;
  date_to: string;
  prev_date_from: string;
  prev_date_to: string;
}

const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** A yyyy-MM-dd day from a request param ('2026-09-01' or a full ISO timestamp), else null. */
export function parseDay(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.slice(0, 10);
  return DAY_RE.test(d) && !Number.isNaN(ms(d)) ? d : null;
}

/** Today as a UTC calendar day. */
export function todayUtc(now = Date.now()): string {
  return utcDay(now);
}

/**
 * The current window plus the previous one of equal length. Missing bounds default to the last 14
 * days ending today, which is what the routes did before. A reversed range is swapped rather than
 * answered with nothing.
 */
export function trafficWindow(startDate: string | null | undefined, endDate: string | null | undefined, now = Date.now()): TrafficWindow {
  let to = parseDay(endDate) ?? todayUtc(now);
  let from = parseDay(startDate) ?? utcDay(ms(to) - 14 * DAY_MS);
  if (ms(from) > ms(to)) [from, to] = [to, from];
  const days = Math.round((ms(to) - ms(from)) / DAY_MS) + 1;
  const prevTo = ms(from) - DAY_MS;
  return { date_from: from, date_to: to, prev_date_from: utcDay(prevTo - (days - 1) * DAY_MS), prev_date_to: utcDay(prevTo) };
}

/**
 * Whether a window can still gain rows: it reaches yesterday or later in UTC. The browser's today
 * can be a UTC day ahead or behind, so yesterday counts too. Such windows get short cache lives;
 * closed windows only change on a backfill, which bumps the data version.
 */
export function windowIsLive(dateTo: string, now = Date.now()): boolean {
  return ms(dateTo) >= ms(todayUtc(now)) - DAY_MS;
}

/** % change the way every AI Traffic figure has always shown it: no previous traffic reads as +100%. */
export function pctChange(cur: number, prev: number): number {
  return prev === 0 ? (cur > 0 ? 100 : 0) : ((cur - prev) / prev) * 100;
}
