/**
 * One definition of "the period, and the period before it", so a delta the agent reports and one the
 * user sees are computed over the same days. The comparison is the equal-length window IMMEDIATELY
 * BEFORE the current one, inclusive on both ends: "same period last month" or "trailing 30 days" drift
 * against the picked range, and the pipes' _prev twins are a plain BETWEEN over what we pass.
 */
import { utcDay } from '@/lib/dates/utc'

/** YYYY-MM-DD, and a date the runtime can actually parse. */
const isValidDate = (s?: string): boolean => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

const DAY_MS = 86_400_000;

/** UTC midnight for a YYYY-MM-DD, so arithmetic never crosses a local DST boundary. */
const toUtcMs = (d: string): number => new Date(`${d}T00:00:00Z`).getTime();

export interface Period {
  /** Current window start, YYYY-MM-DD, inclusive. */
  from: string;
  /** Current window end, YYYY-MM-DD, inclusive. */
  to: string;
  /** Comparison window start, YYYY-MM-DD, inclusive. */
  prevFrom: string;
  /** Comparison window end, YYYY-MM-DD, inclusive. Always the day before `from`. */
  prevTo: string;
  /** Length of each window in days, inclusive of both ends (so a single day is 1, not 0). */
  days: number;
}

export interface PeriodInput {
  date_from?: string;
  date_to?: string;
}

/**
 * Resolve the current window and its comparison window.
 *
 * Defensive on purpose: the model supplies these dates and it does slip. A missing or malformed
 * date falls back to the last `defaultDays` ending today rather than querying an empty range, and a
 * reversed range is swapped rather than producing a negative length that would make every _prev
 * twin read zero.
 */
export function resolvePeriod(input: PeriodInput = {}, defaultDays = 30): Period {
  const todayMs = toUtcMs(utcDay());

  let toMs = isValidDate(input.date_to) ? toUtcMs(input.date_to as string) : todayMs;
  let fromMs = isValidDate(input.date_from)
    ? toUtcMs(input.date_from as string)
    : toMs - (defaultDays - 1) * DAY_MS;

  if (fromMs > toMs) [fromMs, toMs] = [toMs, fromMs];

  const days = Math.round((toMs - fromMs) / DAY_MS) + 1; // inclusive of both ends
  const prevToMs = fromMs - DAY_MS;
  const prevFromMs = prevToMs - (days - 1) * DAY_MS;

  return {
    from: utcDay(fromMs),
    to: utcDay(toMs),
    prevFrom: utcDay(prevFromMs),
    prevTo: utcDay(prevToMs),
    days,
  };
}

/**
 * The four date params in the shape Tinybird pipes take them.
 *
 * Kept next to the resolver so a tool cannot pass date_from/date_to and silently forget the prev
 * pair, which is exactly the bug this module exists to remove.
 */
export function pipeDateParams(p: Period): {
  date_from: string;
  date_to: string;
  prev_date_from: string;
  prev_date_to: string;
} {
  return { date_from: p.from, date_to: p.to, prev_date_from: p.prevFrom, prev_date_to: p.prevTo };
}
