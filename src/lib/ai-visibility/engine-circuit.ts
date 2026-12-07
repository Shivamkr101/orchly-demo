/**
 * Per-engine circuit breaker for every path that buys an engine answer: after FAILURE_THRESHOLD
 * consecutive failures (no success between, no gap over FAILURE_WINDOW) callers skip the engine, and
 * after COOLDOWN one PROBE decides. State is in Upstash for atomic INCR / SET NX across executors.
 * Fails open: a breaker that stopped tracking during its own outage would lose a day of data.
 */
import type { Redis } from '@upstash/redis';
import { getRedis } from '@/lib/cache/redis-cache';
import { isBudgetExceededError } from '@/lib/brightdata/daily-budget';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

const circuitLog = log.child({ module: 'engine-circuit' });

export const ENGINE_CIRCUIT = {
  /*
   * Healthy engines fail rarely and scattered (around 1% of runs), so they never reach eight in a
   * row, while a dead engine does within minutes. Low enough to stop a dead engine inside one
   * orchestrator tick, high enough that a 502 blip does not trip it.
   */
  FAILURE_THRESHOLD: 8,
  /**
   * A run of failures only counts as consecutive while each is within this of the last. Longer
   * than a day because tracking runs as one daily burst: a shorter window expires overnight, and
   * each burst would then send hundreds of scrapes to an engine that failed all of the previous one.
   * Any success still resets it, so a healthy engine's scattered failures never add up.
   */
  FAILURE_WINDOW_S: 26 * 60 * 60,
  /** How long an open circuit skips before one probe is allowed. */
  COOLDOWN_S: 30 * 60,
  /**
   * How long one probe holds the half-open slot. Longer than the slowest scrape the executor will
   * wait for (trigger + the snapshot poll schedule, ~21 min), so a slow probe is not joined by a
   * second one; if a probe dies without reporting, the lease expires and the next run probes.
   */
  PROBE_LEASE_S: 30 * 60,
} as const;

type CircuitRedis = Pick<Redis, 'get' | 'set' | 'del' | 'incr' | 'expire' | 'exists'>;

export type CircuitVerdict =
  | { allowed: true; probe: boolean }
  | { allowed: false; reason: 'open' | 'probe-in-flight'; failures: number };

const keys = (engine: string) => ({
  failures: `circuit:v1:${engine}:failures`,
  open: `circuit:v1:${engine}:open`,
  probe: `circuit:v1:${engine}:probe`,
});

const resolve = (redis: CircuitRedis | null | undefined) => (redis === undefined ? getRedis() : redis);

/** May this engine be scraped right now? */
export async function checkEngineCircuit(engine: string, redis?: CircuitRedis | null): Promise<CircuitVerdict> {
  const r = resolve(redis);
  if (!r) return { allowed: true, probe: false };
  try {
    const k = keys(engine);
    const failures = Number((await r.get<number | string>(k.failures)) ?? 0);
    if (failures < ENGINE_CIRCUIT.FAILURE_THRESHOLD) return { allowed: true, probe: false };
    if (await r.exists(k.open)) return { allowed: false, reason: 'open', failures };
    // Half-open: exactly one run finds out whether the engine is back.
    const leased = (await r.set(k.probe, Date.now(), { nx: true, ex: ENGINE_CIRCUIT.PROBE_LEASE_S })) === 'OK';
    return leased ? { allowed: true, probe: true } : { allowed: false, reason: 'probe-in-flight', failures };
  } catch (e) {
    circuitLog.warn('circuit state unavailable, allowing', { engine, error: errorMessage(e) });
    return { allowed: true, probe: false };
  }
}

/** Report how a real attempt on this engine ended. Never throws. */
export async function recordEngineOutcome(engine: string, ok: boolean, redis?: CircuitRedis | null): Promise<void> {
  const r = resolve(redis);
  if (!r) return;
  const k = keys(engine);
  try {
    if (ok) {
      await r.del(k.failures, k.open, k.probe);
      return;
    }
    const failures = await r.incr(k.failures);
    await r.expire(k.failures, ENGINE_CIRCUIT.FAILURE_WINDOW_S);
    if (failures >= ENGINE_CIRCUIT.FAILURE_THRESHOLD) {
      if (failures === ENGINE_CIRCUIT.FAILURE_THRESHOLD) {
        circuitLog.warn('circuit open', { engine, failures, cooldown_s: ENGINE_CIRCUIT.COOLDOWN_S });
      }
      await r.set(k.open, failures, { ex: ENGINE_CIRCUIT.COOLDOWN_S });
      await r.del(k.probe);
    }
  } catch (e) {
    circuitLog.warn('could not record engine outcome', { engine, error: errorMessage(e) });
  }
}

/**
 * Whether a failure says the ENGINE is unhealthy, as opposed to a fact about one prompt or about us.
 *
 *   "No AI Overview available"  Google chose not to show one for this query. That is an answer.
 *   budget exhausted            our own ceiling, nothing to do with the engine.
 *   circuit open                the breaker's own skip rows; counting them would keep it open forever.
 */
export function countsAgainstEngine(error: unknown): boolean {
  if (isBudgetExceededError(error)) return false;
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/no ai overview available/i.test(message)) return false;
  if (/circuit open/i.test(message)) return false;
  return true;
}
