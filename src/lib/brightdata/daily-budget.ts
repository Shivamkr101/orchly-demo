/**
 * A daily ceiling on Bright Data RECORDS (the unit the plan bills in; responses carry no price). Every
 * path that buys a scrape is a loop that can misbehave, so the ceiling sits well above a normal day
 * (~1,300 prompt scrapes + ~900 perception + Reddit + rank tracking) and only stops a runaway. Counted
 * in Upstash, keyed by UTC day: the check runs before every purchase, too hot for usage_events.
 */
import type { Redis } from '@upstash/redis';
import { getRedis } from '@/lib/cache/redis-cache';
import { captureServerError } from '@/lib/observability/capture-error';
import { utcDay } from '@/lib/dates/utc';
import { log } from '@/lib/log';

/** ~4x a normal day. A ceiling that trips on a busy Monday is a bug, not a safeguard. */
export const DEFAULT_DAILY_RECORD_BUDGET = 10_000;

/** Counter keys outlive their day so a late read near midnight still sees the right total. */
const KEY_TTL_SECONDS = 2 * 24 * 60 * 60;

type CounterRedis = Pick<Redis, 'get' | 'set' | 'incrby' | 'expire'>;

export class BrightdataBudgetExceededError extends Error {
  constructor(
    public readonly used: number,
    public readonly budget: number,
  ) {
    super(`Bright Data daily record budget exhausted (${used}/${budget} records today); scrape skipped`);
    this.name = 'BrightdataBudgetExceededError';
  }
}

export function isBudgetExceededError(err: unknown): boolean {
  return err instanceof BrightdataBudgetExceededError
    || (err instanceof Error && /daily record budget exhausted/i.test(err.message));
}

/** BRIGHTDATA_DAILY_RECORD_BUDGET, or the default when unset or not a positive number. */
export function dailyRecordBudget(raw: string | undefined = process.env.BRIGHTDATA_DAILY_RECORD_BUDGET): number {
  const v = Number(raw);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : DEFAULT_DAILY_RECORD_BUDGET;
}

const budgetDay = (now: Date = new Date()) => utcDay(now);
export const budgetKey = (now: Date = new Date()) => `bd:records:${budgetDay(now)}`;
const alertKey = (now: Date) => `bd:records:alerted:${budgetDay(now)}`;

interface BudgetDeps {
  redis?: CounterRedis | null;
  budget?: number;
  now?: Date;
  report?: (err: Error, context: { source: string; used: number; budget: number }) => Promise<void>;
}

const defaultReport: NonNullable<BudgetDeps['report']> = (err, context) =>
  captureServerError(err, { source: 'brightdata-budget', requested_by: context.source, used: context.used, budget: context.budget });

/**
 * Reserve `records` from today's budget before buying them. Throws BrightdataBudgetExceededError
 * when the purchase would cross the ceiling (and hands the reservation back, so the counter keeps
 * meaning "bought", not "asked for").
 *
 * Fail-open: without Redis, or on a Redis error, the purchase is allowed. The guard protects a
 * margin; a Redis blip must not blank a day of customer tracking data.
 */
export async function reserveBrightdataRecords(records: number, source: string, deps: BudgetDeps = {}): Promise<void> {
  const redis = deps.redis === undefined ? getRedis() : deps.redis;
  if (!redis || !(records > 0)) return;
  const now = deps.now ?? new Date();
  const budget = deps.budget ?? dailyRecordBudget();
  const key = budgetKey(now);

  let used: number;
  try {
    used = await redis.incrby(key, records);
    // Refreshed on every call rather than only the first: one lost EXPIRE would leave a key that
    // never dies. The key is per day anyway, so the TTL is only garbage collection.
    await redis.expire(key, KEY_TTL_SECONDS).catch(() => undefined);
  } catch (e) {
    log.warn('counter unavailable, allowing scrape', { detail: (e as Error)?.message });
    return;
  }

  if (used <= budget) return;

  try {
    await redis.incrby(key, -records);
  } catch {
    // Over-counting after a failed refund only makes the guard stricter for the rest of the day.
  }
  const err = new BrightdataBudgetExceededError(used - records, budget);
  // Reported once per day, not once per refused scrape: a tripped ceiling refuses thousands.
  try {
    const first = (await redis.set(alertKey(now), 1, { nx: true, ex: KEY_TTL_SECONDS })) === 'OK';
    if (first) await (deps.report ?? defaultReport)(err, { source, used: used - records, budget });
  } catch {
    // Reporting must never turn a refusal into a different error.
  }
  log.warn(`refused ${records} record(s) for ${source}: ${err.message}`);
  throw err;
}

/**
 * Read-only check, for callers that want to skip cheaply and record why (the prompt executor) before
 * they reach the purchase. The purchase itself still reserves, so this is advisory, not the gate.
 */
export async function isBrightdataBudgetExhausted(deps: Pick<BudgetDeps, 'redis' | 'budget' | 'now'> = {}): Promise<boolean> {
  const redis = deps.redis === undefined ? getRedis() : deps.redis;
  if (!redis) return false;
  try {
    const used = Number((await redis.get<number | string>(budgetKey(deps.now ?? new Date()))) ?? 0);
    return used >= (deps.budget ?? dailyRecordBudget());
  } catch {
    return false;
  }
}
