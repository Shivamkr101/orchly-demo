/**
 * Which analytics store this install uses, from its environment alone: CLICKHOUSE_URL selects
 * plain ClickHouse (Docker self-hosts), otherwise Tinybird (Vercel and Cloudflare). Nothing else
 * decides it, so the env check, the adapter and the job registry always agree.
 */

export type AnalyticsBackend = 'tinybird' | 'clickhouse';

type Env = Record<string, string | undefined>;

export function analyticsBackend(env: Env = process.env): AnalyticsBackend {
  return env.CLICKHOUSE_URL?.trim() ? 'clickhouse' : 'tinybird';
}

/**
 * Whether the app can write analytics rows at all. Writers that run inside another flow (publishing
 * an answer, saving a catalog) skip their analytics write when this is false instead of failing it.
 */
export function analyticsWritable(env: Env = process.env): boolean {
  return analyticsBackend(env) === 'clickhouse' || Boolean(env.TINYBIRD_INGEST_TOKEN?.trim());
}
