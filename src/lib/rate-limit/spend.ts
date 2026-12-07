/**
 * One rate limiter for every route that spends model or scraping budget in the request. Credits bound
 * what an organization pays, not how fast one session can make us pay a vendor. Two sliding windows
 * per kind of spend: per USER stops a runaway tab, per WORKSPACE stops many people draining one org.
 * Fails closed: if Redis is unconfigured, down or slower than a second, a per-instance in-memory
 * window applies the same limits (coarser, never unlimited).
 */
import { NextResponse } from 'next/server';
import { Ratelimit, type Duration } from '@upstash/ratelimit';
import { getRedis } from '@/lib/cache/redis-cache';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

/** A window: this many requests per this long. */
export type Window = readonly [count: number, per: Duration];

/**
 * Per kind of spend, the user and workspace windows. Most are per minute, sized for a person working
 * quickly by hand with room to spare; anything above is a loop. Prompt research runs for minutes and
 * costs more per run, so its windows are an hour per person and a day per workspace.
 */
export const SPEND_LIMITS = {
  /**
   * An agent chat turn: up to 28 model steps each. Generous for real use (nobody reads more than a
   * handful of streamed answers a minute) while stopping a loop or a scripted account.
   */
  chat: { user: [20, '1 m'], workspace: [60, '1 m'] },
  /** One or a few text-model calls (topics, a comment, an outreach email, prompt wording). */
  model: { user: [20, '1 m'], workspace: [60, '1 m'] },
  /** Image generation, the most expensive single call. */
  image: { user: [6, '1 m'], workspace: [20, '1 m'] },
  /** Page scrapes, web search, contact enrichment, backlink authority lookups. */
  scrape: { user: [20, '1 m'], workspace: [60, '1 m'] },
  /** Keyword data from DataForSEO (a table enrichment can be hundreds of rows per request). */
  keyword_data: { user: [10, '1 m'], workspace: [30, '1 m'] },
  /** Embeddings: cheap per call, but a Brand Brain import can be many. */
  embed: { user: [60, '1 m'], workspace: [200, '1 m'] },
  /** A full prompt research run: topics, research and writing. */
  prompt_research: { user: [10, '1 h'], workspace: [40, '1 d'] },
  /** Topic suggestions for prompt research: one model call, so looser. */
  prompt_topics: { user: [30, '1 h'], workspace: [150, '1 d'] },
  /**
   * "Run all": every enabled prompt on every model, past the once-a-day dedupe, so one request can
   * be hundreds of answers. A cooldown rather than a rate.
   */
  prompt_run_all: { user: [2, '1 h'], workspace: [2, '1 h'] },
  /** Re-reading a workspace's key pages now: one request scrapes every page again. */
  site_reread: { user: [5, '1 h'], workspace: [10, '1 d'] },
  /**
   * Scrapes before the caller has a workspace, which no credit meters. Onboarding reads one site,
   * so a handful a day per person is plenty. Only the user window applies.
   */
  onboarding_scrape: { user: [10, '1 d'], workspace: [10, '1 d'] },
} as const satisfies Record<string, { user: Window; workspace: Window }>;

export type SpendKind = keyof typeof SPEND_LIMITS;
type Scope = 'user' | 'workspace';

export interface SpendLimitResult {
  ok: boolean;
  /** Which window refused, for the message. */
  scope?: Scope;
  /** Unix ms when the caller may retry. */
  reset?: number;
}

export interface SpendCaller {
  /** Null for API-key calls, which have only the workspace window. */
  userId: string | null;
  /** Absent for the few routes that run before a workspace exists (onboarding scrape). */
  workspaceId?: string | null;
}

const UNIT_MS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** A Duration such as '1 m' or '1 d' in milliseconds. */
export function durationMs(d: Duration): number {
  const [, n, unit] = /^(\d+)\s*(ms|s|m|h|d)$/.exec(d) ?? [];
  if (!n) throw new Error(`Unsupported rate-limit window: ${d}`);
  return Number(n) * UNIT_MS[unit as keyof typeof UNIT_MS];
}

// In-memory sliding window: the fallback, and the whole limiter where Redis is absent

const local = new Map<string, number[]>();

/** Exposed for tests. */
export function localSlidingWindow(key: string, limit: number, windowMs = 60_000, now = Date.now()): { ok: boolean; reset: number } {
  const hits = (local.get(key) ?? []).filter((t) => now - t < windowMs);
  const ok = hits.length < limit;
  if (ok) hits.push(now);
  if (local.size > 10_000) local.clear();
  local.set(key, hits);
  return { ok, reset: ok ? now : hits[0] + windowMs };
}

/** Exposed for tests. */
export function __resetLocalSpendLimits(): void {
  local.clear();
}

// Redis

const limiters = new Map<string, Ratelimit>();
function redisLimiter(prefix: string, [count, per]: Window): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  const key = `${prefix}:${count}/${per}`;
  let lim = limiters.get(key);
  if (!lim) {
    lim = new Ratelimit({
      redis,
      // A sliding window rather than a bucket: each request is a discrete human action, and a burst
      // allowance would let a script spend the whole window at once.
      limiter: Ratelimit.slidingWindow(count, per),
      prefix,
      ephemeralCache: new Map(),
      timeout: 1_000,
      analytics: false,
    });
    limiters.set(key, lim);
  }
  return lim;
}

/**
 * Count one request from `id` against a sliding window kept under `prefix`. For limits that are not
 * per user or workspace, such as per share token or per IP. Same fail-closed fallback as below.
 */
export async function limitWindow(prefix: string, id: string, window: Window): Promise<{ ok: boolean; reset: number }> {
  const fallback = () => localSlidingWindow(`${prefix}:${id}`, window[0], durationMs(window[1]));
  const lim = redisLimiter(prefix, window);
  if (!lim) return fallback();
  try {
    const res = await lim.limit(id);
    // A timed-out call is reported as success by the library; answer from memory instead.
    if (res.reason === 'timeout') return fallback();
    return { ok: res.success, reset: res.reset };
  } catch (e) {
    log.warn('rate limit fell back to the local window', { prefix, error: errorMessage(e) });
    return fallback();
  }
}

function limitOne(kind: SpendKind, scope: Scope, id: string): Promise<{ ok: boolean; reset: number }> {
  // The chat limiter keeps the keys it had before it joined this module, so windows in flight carry over.
  const prefix = kind === 'chat' ? `orchly:agent:rl:${scope}` : `orchly:spend:rl:${kind}:${scope}`;
  return limitWindow(prefix, `${scope === 'user' ? 'u' : 'w'}:${id}`, SPEND_LIMITS[kind][scope]);
}

const open = Promise.resolve({ ok: true, reset: 0 });

/** Check and count one request of this kind against the caller's user and workspace windows. */
export async function checkSpendLimit(kind: SpendKind, caller: SpendCaller): Promise<SpendLimitResult> {
  const [u, w] = await Promise.all([
    caller.userId ? limitOne(kind, 'user', caller.userId) : open,
    caller.workspaceId ? limitOne(kind, 'workspace', caller.workspaceId) : open,
  ]);
  if (!u.ok) return { ok: false, scope: 'user', reset: u.reset };
  if (!w.ok) return { ok: false, scope: 'workspace', reset: w.reset };
  return { ok: true };
}

function retryAfterSeconds(result: SpendLimitResult): number {
  return Math.max(1, Math.ceil(((result.reset ?? Date.now() + 60_000) - Date.now()) / 1000));
}

function inAbout(seconds: number): string {
  if (seconds >= 5400) return `in about ${Math.round(seconds / 3600)} hours`;
  if (seconds >= 90) return `in about ${Math.round(seconds / 60)} minutes`;
  return `in ${seconds}s`;
}

/** The sentence for a refusal, one a person can act on. */
export function spendLimitMessage(result: SpendLimitResult): string {
  const when = inAbout(retryAfterSeconds(result));
  return result.scope === 'workspace'
    ? `This workspace is making these requests faster than we allow. Try again ${when}.`
    : `You are making these requests too quickly. Try again ${when}.`;
}

/** The 429. A NextResponse, so wrappers that pass one through keep it. */
export function spendLimitResponse(result: SpendLimitResult): NextResponse {
  return NextResponse.json(
    { error: 'rate_limited', message: spendLimitMessage(result), scope: result.scope },
    { status: 429, headers: { 'retry-after': String(retryAfterSeconds(result)) } },
  );
}

/**
 * For a route handler: null when the request may go ahead, else the 429 to return.
 *
 *   const limited = await limitSpend('model', { userId: user.id, workspaceId });
 *   if (limited) return limited;
 */
export async function limitSpend(kind: SpendKind, caller: SpendCaller): Promise<NextResponse | null> {
  const r = await checkSpendLimit(kind, caller);
  return r.ok ? null : spendLimitResponse(r);
}
