/**
 * Server-side cache over Upstash Redis for expensive dashboard payloads, so repeat loads, filter
 * toggles and teammates on the same workspace don't re-run the pipe fan-out. The client auto-pipelines
 * commands issued in the same tick. Fail-open: without Upstash, or on a Redis error, every function
 * falls through to compute. Caching is an optimization, never a dependency.
 */

import { createHash } from 'crypto';
import { Redis } from '@upstash/redis';
import { after } from 'next/server';
import { log } from '@/lib/log';

let _redis: Redis | null | undefined;

export function getRedis(): Redis | null {
  if (_redis !== undefined) return _redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  _redis = url && token ? new Redis({ url, token, enableAutoPipelining: true }) : null;
  if (!_redis) log.warn('Upstash not configured, server cache disabled (pass-through).');
  return _redis;
}

/**
 * Schedule a fire-and-forget promise so the platform does not freeze it mid-flight.
 *
 * On Vercel a function can be suspended as soon as the response is sent, so a bare `void p` write
 * may silently never land. Inside a request, Next's after() keeps the instance alive until it
 * settles. Outside one (Inngest, scripts, tests) after() throws, and plain `void` is fine there
 * because nothing freezes the process early.
 */
export function runAfter(task: Promise<unknown>): void {
  const settled = task.catch((e) => log.warn('background write failed (non-fatal)', { detail: (e as Error)?.message }));
  try {
    after(settled);
  } catch {
    void settled;
  }
}

/*
 * Per-workspace, per-domain data version
 * A TTL answers "how long is this probably still true?" with a guess. For analytics reads the true
 * answer is known exactly: a cached row stays valid until a sync writes new rows for that workspace.
 * So the ingest bumps a counter and every cached read folds it into its key. A completed sync makes
 * every previously cached answer for that workspace unreachable at once, with nothing to tune.
 *
 * Versions are split by domain (`dv:{ws}:{domain}`) so a GSC sync retires Organic answers without
 * also expiring Shopping or AI Visibility.
 *
 * Reads are hot (one dashboard fans out many reads) and a version changes a few times a day, so it
 * is memoised in-process for a few seconds, and concurrent reads of the same version share one Redis
 * GET. Worst case a reader is that many seconds behind a sync. Fail-open like everything else here:
 * no Redis, or a Redis error, degrades to the constant '0', which simply restores plain TTL behaviour.
 */
export type DataDomain = 'organic' | 'visibility' | 'traffic' | 'shopping' | 'site-health' | 'pages' | 'gsc-indexing';

const DATA_VERSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const LOCAL_VERSION_MS = 10_000;
const LOCAL_VERSION_MAX = 500;
const localVersions = new Map<string, { v: string; at: number }>();
const versionReads = new Map<string, Promise<string>>();

const versionKey = (workspaceId: string, domain: DataDomain) => `dv:${workspaceId}:${domain}`;
const asVersion = (raw: unknown) => (raw === null || raw === undefined ? '0' : String(raw));

function rememberVersion(key: string, v: string) {
  if (localVersions.size > LOCAL_VERSION_MAX) localVersions.clear();
  localVersions.set(key, { v, at: Date.now() });
}

function freshLocalVersion(key: string): string | null {
  const hit = localVersions.get(key);
  return hit && Date.now() - hit.at < LOCAL_VERSION_MS ? hit.v : null;
}

/** Current data version for one domain of a workspace. '0' when unknown, a valid, stable key part. */
export async function getDataVersion(workspaceId: string, domain: DataDomain): Promise<string> {
  if (!workspaceId) return '0';
  const redis = getRedis();
  if (!redis) return '0';

  const key = versionKey(workspaceId, domain);
  const local = freshLocalVersion(key);
  if (local !== null) return local;

  const pending = versionReads.get(key);
  if (pending) return pending;

  const read = (async () => {
    try {
      const v = asVersion(await redis.get<string | number>(key));
      rememberVersion(key, v);
      return v;
    } catch (e) {
      log.warn('data-version read failed (using last known)', { detail: (e as Error)?.message });
      return localVersions.get(key)?.v ?? '0';
    } finally {
      versionReads.delete(key);
    }
  })();
  versionReads.set(key, read);
  return read;
}

/** Several domains' versions in one MGET (locally memoised ones are not re-read). */
export async function getDataVersions<D extends DataDomain>(
  workspaceId: string,
  domains: readonly D[],
): Promise<Record<D, string>> {
  const out = {} as Record<D, string>;
  const redis = getRedis();
  if (!workspaceId || !redis) {
    for (const d of domains) out[d] = '0';
    return out;
  }

  const missing: D[] = [];
  for (const d of domains) {
    const local = freshLocalVersion(versionKey(workspaceId, d));
    if (local !== null) out[d] = local;
    else missing.push(d);
  }
  if (!missing.length) return out;

  try {
    const raw = await redis.mget<(string | number | null)[]>(...missing.map((d) => versionKey(workspaceId, d)));
    missing.forEach((d, i) => {
      const v = asVersion(raw[i]);
      rememberVersion(versionKey(workspaceId, d), v);
      out[d] = v;
    });
  } catch (e) {
    log.warn('data-version mget failed (using last known)', { detail: (e as Error)?.message });
    for (const d of missing) out[d] = localVersions.get(versionKey(workspaceId, d))?.v ?? '0';
  }
  return out;
}

/**
 * Invalidate every cached read of one domain for a workspace. Called by the ingest once new rows
 * have landed. An extra bump is harmless: it costs one recompute, never a wrong answer.
 */
export async function bumpDataVersion(workspaceId: string, domain: DataDomain): Promise<void> {
  if (!workspaceId) return;
  const redis = getRedis();
  if (!redis) return;
  const key = versionKey(workspaceId, domain);
  try {
    const [next] = await Promise.all([redis.incr(key), redis.expire(key, DATA_VERSION_TTL_SECONDS)]);
    rememberVersion(key, String(next));
  } catch (e) {
    log.warn('data-version bump failed (non-fatal)', { detail: (e as Error)?.message });
  }
}

/**
 * Cache-aside: return the cached value for `key`, else run `fn`, store it with `ttlSeconds`, return.
 * @upstash/redis serializes/deserializes JSON automatically, so `fn` may return any JSON value.
 */
export async function withCache<T>(
  key: string,
  ttlSeconds: number | ((value: T) => number),
  fn: () => Promise<T>,
): Promise<T> {
  const redis = getRedis();
  if (!redis) return fn();

  try {
    const hit = await redis.get<T>(key);
    if (hit !== null && hit !== undefined) return hit;
  } catch (e) {
    log.warn('get failed (computing fresh)', { detail: (e as Error)?.message });
  }

  const value = await fn();
  // TTL may depend on what came back: an EMPTY analytics result usually means "the sync hasn't landed
  // this data yet", not a settled answer, and pinning that for the full TTL is what made a dashboard
  // show zeros for an hour after a backfill. See EMPTY_RESULT_TTL_SECONDS in tinybird/query.ts.
  const ttl = typeof ttlSeconds === 'function' ? ttlSeconds(value) : ttlSeconds;

  /*
   * Store best-effort and WITHOUT awaiting: nothing in the response depends on the write landing.
   * (A Redis round trip is a few ms from Vercel iad1; the 220-370ms once quoted here was measured
   * from India.) runAfter keeps the instance alive until the write settles.
   */
  runAfter(redis.set(key, value as unknown as string, { ex: ttl }));

  return value;
}

/**
 * Stale-while-revalidate variant for expensive computations (the AI-visibility pipe bundle
 * takes 3-6s to build). A value younger than freshSeconds is served as-is; an older one is
 * served IMMEDIATELY with stale=true so the caller can refresh it off the request path
 * (Next's after()); only a complete miss computes inline. maxAgeSeconds bounds how old a
 * value may be served at all. Same fail-open contract as withCache.
 */
export async function withStaleWhileRevalidate<T>(
  key: string,
  freshSeconds: number,
  maxAgeSeconds: number,
  fn: () => Promise<T>,
): Promise<{ value: T; stale: boolean; refresh: (() => Promise<void>) | null }> {
  const redis = getRedis();
  const compute = async () => {
    const value = await fn();
    if (redis) {
      runAfter(redis.set(key, { t: Date.now(), v: value } as unknown as string, { ex: maxAgeSeconds }));
    }
    return value;
  };
  if (!redis) return { value: await fn(), stale: false, refresh: null };

  try {
    const hit = await redis.get<{ t: number; v: T }>(key);
    if (hit && typeof hit.t === 'number') {
      const age = (Date.now() - hit.t) / 1000;
      if (age < freshSeconds) return { value: hit.v, stale: false, refresh: null };
      if (age < maxAgeSeconds) {
        // Dedupe refreshes within this lambda instance; cross-instance doubles are
        // rare and idempotent.
        const refresh = swrInFlight.has(key)
          ? null
          : async () => {
              swrInFlight.add(key);
              try { await compute(); } catch (e) {
                log.warn('swr refresh failed (stale value stands)', { detail: (e as Error)?.message });
              } finally { swrInFlight.delete(key); }
            };
        return { value: hit.v, stale: true, refresh };
      }
    }
  } catch (e) {
    log.warn('swr get failed (computing fresh)', { detail: (e as Error)?.message });
  }

  return { value: await compute(), stale: false, refresh: null };
}
const swrInFlight = new Set<string>();

/*
 * Whole-view cache
 * One dashboard view (a bundle route's full JSON payload) cached under a key that carries the
 * domain's data version. Because a sync bumps the version, the TTL does not decide freshness and can
 * be hours. Empty payloads get a short TTL: zero rows usually means "not ingested yet", not an answer.
 *
 * Within one instance, concurrent misses for the same key share one compute.
 */
const VIEW_TTL_SECONDS = 6 * 60 * 60;
const VIEW_EMPTY_TTL_SECONDS = 60;
const viewInFlight = new Map<string, Promise<unknown>>();

export interface ViewCacheOptions<T> {
  /** Always the workspace id from getWorkspaceContext, never one read from the request. */
  workspaceId: string;
  /** Which data version retires this view. */
  domain: DataDomain;
  /** Stable view name, e.g. 'ai-traffic-overview'. Bump a suffix ('...:v2') when the payload shape changes. */
  view: string;
  /** Everything the payload depends on besides the workspace: dates, filters, brand, etc. */
  params: Record<string, unknown>;
  ttlSeconds?: number;
  emptyTtlSeconds?: number;
  /** Decides the short TTL. Default: null/undefined, or an empty array. */
  isEmpty?: (value: T) => boolean;
  /** Skip the read and recompute, still writing the result (background warmers, forced refresh). */
  bypass?: boolean;
  compute: () => Promise<T>;
}

/** Order-independent JSON of params, so {a,b} and {b,a} (and unsorted arrays of ids) share a key. */
function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).sort().join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort()
      .filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== '')
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function hashParams(params: Record<string, unknown>): string {
  return createHash('sha1').update(stableStringify(params)).digest('hex').slice(0, 24);
}

const defaultIsEmpty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
const isDev = process.env.NODE_ENV === 'development';

/** A whole dashboard view, versioned: vc1:{view}:{ws}:{dataVersion}:{hash(params)}. The default for bundle routes. */
export async function withViewCache<T>(o: ViewCacheOptions<T>): Promise<T> {
  const started = Date.now();
  const dv = await getDataVersion(o.workspaceId, o.domain);
  const key = `vc1:${o.view}:${o.workspaceId}:${dv}:${hashParams(o.params)}`;
  const redis = getRedis();

  if (redis && !o.bypass) {
    try {
      const hit = await redis.get<T>(key);
      if (hit !== null && hit !== undefined) {
        if (isDev) log.info(`hit ${o.view} ${Date.now() - started}ms`);
        return hit;
      }
    } catch (e) {
      log.warn('view get failed (computing fresh)', { detail: (e as Error)?.message });
    }
  }

  const pending = viewInFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;

  const run = (async () => {
    try {
      const value = await o.compute();
      if (redis) {
        const empty = (o.isEmpty ?? defaultIsEmpty)(value);
        const ttl = empty ? o.emptyTtlSeconds ?? VIEW_EMPTY_TTL_SECONDS : o.ttlSeconds ?? VIEW_TTL_SECONDS;
        runAfter(redis.set(key, value as unknown as string, { ex: ttl }));
      }
      if (isDev) log.info(`miss ${o.view} ${Date.now() - started}ms`);
      return value;
    } finally {
      viewInFlight.delete(key);
    }
  })();
  viewInFlight.set(key, run);
  return run;
}

/**
 * The two halves of cache-aside, for callers that cannot use `withCache`.
 *
 * `withCache` computes ONE value per key, which is wrong for a batch: reading ten videos would mean
 * ten API calls, one per key, when the upstream takes fifty ids at a time. These let a caller read
 * the hits, fetch only the misses in one call, and write each result back under its own key, which
 * is what makes the next page share them.
 *
 * Fail-open like everything else here: no Redis, no cache, no error.
 */
export async function getCached<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    return (await redis.get<T>(key)) ?? null;
  } catch (e) {
    log.warn('get failed', { detail: (e as Error).message });
    return null;
  }
}

export async function setCached<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch (e) {
    log.warn('set failed', { detail: (e as Error).message });
  }
}

/**
 * Claim a key once: true the first time within `ttlSeconds`, false for every later claim. Atomic
 * (SET NX), so two requests racing cannot both win.
 *
 * Fail-open by default like everything else here: without Redis, or on a Redis error, every claim
 * succeeds. That suits the throttles (a missed throttle costs one extra bump). `failClosed` is for
 * replay protection, where a claim that cannot be recorded must refuse: a Redis error returns false,
 * and so does a missing Redis in production (local development without Redis still passes).
 */
export async function claimOnce(
  key: string,
  ttlSeconds: number,
  { failClosed = false }: { failClosed?: boolean } = {},
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return !(failClosed && process.env.NODE_ENV === 'production');
  try {
    return (await redis.set(key, 1, { nx: true, ex: ttlSeconds })) === 'OK';
  } catch (e) {
    log.warn(`claimOnce failed (${failClosed ? 'refusing' : 'allowing'})`, { detail: (e as Error)?.message });
    return !failClosed;
  }
}

/** Build a stable cache key from a prefix + params (order-independent). */
export function cacheKey(prefix: string, params: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const k of Object.keys(params).sort()) {
    const v = params[k];
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${k}=${Array.isArray(v) ? [...v].map(String).sort().join(',') : String(v)}`);
  }
  const joined = parts.join('&');
  // Long param sets (a tag filter carries up to hundreds of prompt ids) are hashed so keys stay small.
  return joined.length > 512
    ? `${prefix}:h:${createHash('sha1').update(joined).digest('hex')}`
    : `${prefix}:${joined}`;
}

/** Invalidate one or more keys (best-effort). */
export async function invalidate(...keys: string[]): Promise<void> {
  const redis = getRedis();
  if (!redis || keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch (e) {
    log.warn('del failed (non-fatal)', { detail: (e as Error)?.message });
  }
}
