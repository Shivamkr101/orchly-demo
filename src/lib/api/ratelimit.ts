// Rate limiting for the public API and MCP: one token bucket per organization, sized by plan, where
// each endpoint costs a number of tokens (a KPI read 1, starting an agent run 10). Per organization
// because the plan is the organization's: an agency with twelve keys does not get twelve plans.
// OAuth callers are limited by the workspace's organization; calls naming no workspace, per person.
import { Ratelimit } from '@upstash/ratelimit';
import { getRedis } from '@/lib/cache/redis-cache';
import { log } from '@/lib/log';

export interface RateLimitResult {
  ok: boolean;
  /** The plan's hourly allowance (what RateLimit-Limit reports). */
  limit: number;
  remaining: number;
  /** Unix ms when a token is next available. */
  reset: number;
}

interface Shape { refillPerMinute: number; burst: number }

/**
 * Refills at the hourly limit spread over the hour and holds five minutes of budget, so a report
 * pulling twenty endpoints at once goes through and a runaway loop is stopped within minutes rather
 * than spending its whole hour in one burst.
 */
export function bucketShape(hourlyLimit: number): Shape {
  const refillPerMinute = Math.max(1, Math.ceil(hourlyLimit / 60));
  const burst = Math.max(10, Math.ceil(hourlyLimit / 12));
  return { refillPerMinute, burst };
}

const limiters = new Map<number, Ratelimit>();
function redisLimiter(hourlyLimit: number): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  let lim = limiters.get(hourlyLimit);
  if (!lim) {
    const { refillPerMinute, burst } = bucketShape(hourlyLimit);
    lim = new Ratelimit({
      redis,
      limiter: Ratelimit.tokenBucket(refillPerMinute, '1 m', burst),
      prefix: 'orchly:api:rl2',
      // Identifiers known to be out of tokens are refused from memory until their reset, so an
      // exhausted client hammering the API costs no Redis round trips.
      ephemeralCache: new Map(),
      timeout: 1_000,
      analytics: false,
    });
    limiters.set(hourlyLimit, lim);
  }
  return lim;
}

/* In-memory bucket: the fallback, and the whole limiter where Redis is absent. */
// Redis unreachable or unconfigured must not mean "unlimited": each instance keeps its own bucket
// and falls back to it (coarser, but never open), including for a Redis call slower than a second.
const local = new Map<string, { tokens: number; at: number }>();
function localLimit(id: string, hourlyLimit: number, cost: number): RateLimitResult {
  const { refillPerMinute, burst } = bucketShape(hourlyLimit);
  const now = Date.now();
  const b = local.get(id) ?? { tokens: burst, at: now };
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 60_000) * refillPerMinute);
  b.at = now;
  const ok = b.tokens >= cost;
  if (ok) b.tokens -= cost;
  if (local.size > 10_000) local.clear();
  local.set(id, b);
  const wait = ok ? 0 : Math.ceil(((cost - b.tokens) / refillPerMinute) * 60_000);
  return { ok, limit: hourlyLimit, remaining: Math.max(0, Math.floor(b.tokens)), reset: now + wait };
}

/** Spend `cost` tokens from `id`'s bucket. */
export async function consume(id: string, hourlyLimit: number, cost = 1): Promise<RateLimitResult> {
  const lim = redisLimiter(hourlyLimit);
  if (!lim) return localLimit(id, hourlyLimit, cost);
  try {
    const res = await lim.limit(id, { rate: cost });
    // A timed-out call is reported as success by the library; answer from memory instead.
    if (res.reason === 'timeout') return localLimit(id, hourlyLimit, cost);
    return { ok: res.success, limit: hourlyLimit, remaining: Math.max(0, res.remaining), reset: res.reset };
  } catch (e) {
    log.warn('rate limit fell back to local bucket', { detail: (e as Error)?.message });
    return localLimit(id, hourlyLimit, cost);
  }
}

export function rateLimitHeaders(r: RateLimitResult): Record<string, string> {
  const resetSec = Math.max(0, Math.ceil((r.reset - Date.now()) / 1000));
  return {
    'RateLimit-Limit': String(r.limit),
    'RateLimit-Remaining': String(r.remaining),
    'RateLimit-Reset': String(resetSec),
    'X-RateLimit-Limit': String(r.limit),
    'X-RateLimit-Remaining': String(r.remaining),
    'X-RateLimit-Reset': String(resetSec),
  };
}

/*
 * Failed authentication is limited per client IP before any database work. Keys are 192-bit random
 * and cannot be guessed, so this is not about brute force: it stops a misconfigured client or a
 * scraper retrying a dead key thousands of times a minute from costing a lookup each time.
 */
export async function consumeAuthFailure(ip: string): Promise<boolean> {
  const r = await consume(`authfail:${ip}`, 600, 1);
  return r.ok;
}
