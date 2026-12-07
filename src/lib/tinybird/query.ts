/**
 * Server-side analytics reads for API routes: endpoint reads plus the opt-in Redis cache over them.
 * Every read goes through queryEndpoint (src/lib/analytics/query.ts), which checks the endpoint name
 * against the generated registry and refuses a read without a valid workspace_id, because the read
 * token itself can see every tenant.
 */

import { withCache, cacheKey, getDataVersion, type DataDomain } from '@/lib/cache/redis-cache';
import type { PipeParams } from '@/lib/analytics/params';
import type { PipeName } from '@/lib/analytics/pipe-registry.generated';
import { queryEndpoint } from '@/lib/analytics/query';
import { recordTiming } from '@/lib/perf/server-timing';
import { assertWorkspaceScoped } from './tenancy';

export type { PipeParams, PipeName };

/**
 * Read an endpoint and return its `data` rows (typed by the caller). Undefined/null/empty params
 * are omitted; arrays are sent comma-joined (Tinybird Array() param). Timeout and retry live in the
 * backend adapter (src/lib/analytics/tinybird.ts).
 */
export async function queryPipe<T = Record<string, unknown>>(
  pipe: PipeName,
  params: PipeParams,
): Promise<T[]> {
  assertWorkspaceScoped(pipe, params);
  const started = performance.now();
  try {
    return await queryEndpoint<T>(pipe, params);
  } finally {
    // Feeds the route's Server-Timing header when one is active (no-op otherwise).
    recordTiming('tb', performance.now() - started);
  }
}

/** Convenience: query a pipe expected to return a single row (or null). */
export async function queryPipeOne<T = Record<string, unknown>>(
  pipe: PipeName,
  params: PipeParams,
): Promise<T | null> {
  const rows = await queryPipe<T>(pipe, params);
  return rows[0] ?? null;
}

// Cached variants
// Opt-in server-side cache over queryPipe, keyed by pipe + params. Dashboard analytics tolerate a
// few minutes of staleness (data lands ~every 15 min), so this turns repeat loads / filter toggles
// into a single Redis read. Used by the AI-visibility + shopping read routes (alias-imported as
// queryPipe). NOT applied to the core queryPipe, which is shared by background jobs / agent tools /
// other analytics domains that may need freshness. Fail-open (see withCache).
const PIPE_CACHE_TTL_SECONDS = Number(process.env.TINYBIRD_PIPE_CACHE_TTL_SECONDS ?? 900);
/*
 * An empty pipe result is cached for seconds, not the full TTL. Zero rows nearly always means the data
 * hasn't been ingested YET (a backfill still fanning out, a property connected minutes ago) rather than a
 * settled answer, and the long TTL turned that into an hour of zeroed KPI cards even after the sync
 * finished. Recomputing an empty result costs a single-digit-ms pipe call, so the retry is nearly free.
 */
const EMPTY_RESULT_TTL_SECONDS = Number(process.env.TINYBIRD_EMPTY_CACHE_TTL_SECONDS ?? 60);

/*
 * Bumped when a pipe's OUTPUT SHAPE changes.
 *
 * The cache key is built from the pipe name and its params, so adding a column to a pipe does not
 * invalidate anything: the route keeps reading rows that lack the new field until the TTL expires,
 * and a missing number reads as 0. That is how the per-prompt share of voice showed 0 for every row
 * straight after a deploy. Bumping this retires every entry at once.
 */
const PIPE_SCHEMA_VERSION = 6;

/** Shared body. `dataVersion` scopes the key to a generation of the workspace's data (see below). */
async function cachedPipeRead<T>(
  pipe: PipeName,
  params: PipeParams,
  ttlSeconds: number,
  dataVersion: string,
): Promise<T[]> {
  assertWorkspaceScoped(pipe, params); // before the cache, so a cached answer is never served unscoped
  const key = cacheKey(`tbp${PIPE_SCHEMA_VERSION}d${dataVersion}:${pipe}`, params as Record<string, unknown>);
  return withCache<T[]>(key, (rows) => (rows.length ? ttlSeconds : EMPTY_RESULT_TTL_SECONDS), () =>
    queryPipe<T>(pipe, params),
  );
}

export async function cachedQueryPipe<T = Record<string, unknown>>(
  pipe: PipeName,
  params: PipeParams,
  ttlSeconds: number = PIPE_CACHE_TTL_SECONDS,
): Promise<T[]> {
  return cachedPipeRead<T>(pipe, params, ttlSeconds, '0');
}

// Organic analytics (GSC / GA4) refresh once daily (GSC lags ~2 days), so a longer TTL is both safe
// and higher-hit-rate than the visibility default. Same cache/key mechanism, just a bigger window.
const ORGANIC_CACHE_TTL_SECONDS = Number(process.env.TINYBIRD_ORGANIC_CACHE_TTL_SECONDS ?? 3600);

/** Keyed by one domain's data version of the workspace in params.workspace_id. */
async function versionedPipeRead<T>(domain: DataDomain, pipe: PipeName, params: PipeParams, ttlSeconds: number): Promise<T[]> {
  const version = await getDataVersion(String(params.workspace_id ?? ''), domain);
  return cachedPipeRead<T>(pipe, params, ttlSeconds, `${domain}.${version}`);
}

/*
 * Organic reads are keyed by the workspace's 'organic' DATA VERSION, which the GSC/GA ingest bumps
 * whenever it writes new rows. That is what makes the hour-long TTL safe: a completed sync retires the
 * workspace's cached answers immediately instead of leaving a read taken mid-backfill (empty, or
 * worse, partial) standing until the clock runs out.
 */
export async function cachedQueryPipeOrganic<T = Record<string, unknown>>(
  pipe: PipeName,
  params: PipeParams,
  ttlSeconds: number = ORGANIC_CACHE_TTL_SECONDS,
): Promise<T[]> {
  return versionedPipeRead<T>('organic', pipe, params, ttlSeconds);
}
