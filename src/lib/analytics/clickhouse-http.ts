/**
 * ClickHouse over its HTTP interface, with fetch only, so the same code runs in Node and in Workers.
 * The SQL goes in the POST body, or in the `query` parameter when the body carries insert data.
 * Settings are URL parameters; credentials are headers, never part of a URL that could be logged.
 */
import { AnalyticsQueryError } from './errors';

export interface ClickHouseConfig {
  url: string;
  user?: string;
  password?: string;
  database?: string;
}

type Env = Record<string, string | undefined>;

/** The server the app reads and writes with (CLICKHOUSE_URL and its credentials). */
export function clickhouseConfig(env: Env = process.env): ClickHouseConfig {
  const url = env.CLICKHOUSE_URL?.trim();
  if (!url) throw new Error('CLICKHOUSE_URL not configured');
  return {
    url: url.replace(/\/+$/, ''),
    user: env.CLICKHOUSE_USER?.trim() || undefined,
    password: env.CLICKHOUSE_PASSWORD ?? undefined,
    database: env.CLICKHOUSE_DATABASE?.trim() || undefined,
  };
}

export type Settings = Record<string, string | number>;

export interface ClickHouseRequest {
  sql: string;
  /** Insert data; the SQL then travels as the `query` parameter. */
  body?: string;
  settings?: Settings;
  /** Abort after this long. 0 or undefined: no client-side timeout. */
  timeoutMs?: number;
  config?: ClickHouseConfig;
  /** What the request is, for the error message ("pipe overview_kpis", "insert into gsc_facts"). */
  label: string;
}

/** A backtick-quoted identifier. */
export const chIdent = (name: string) => `\`${name.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;

/** Send one request. Throws AnalyticsQueryError with the server's status and message on failure. */
async function clickhouseFetch(req: ClickHouseRequest): Promise<Response> {
  const config = req.config ?? clickhouseConfig();
  const params = new URLSearchParams();
  if (config.database) params.set('database', config.database);
  for (const [k, v] of Object.entries(req.settings ?? {})) params.set(k, String(v));
  if (req.body !== undefined) params.set('query', req.sql);
  const headers: Record<string, string> = { 'Content-Type': 'text/plain; charset=utf-8' };
  if (config.user) headers['X-ClickHouse-User'] = config.user;
  if (config.password) headers['X-ClickHouse-Key'] = config.password;

  const res = await fetch(`${config.url}/?${params}`, {
    method: 'POST',
    headers,
    body: req.body ?? req.sql,
    cache: 'no-store',
    ...(req.timeoutMs ? { signal: AbortSignal.timeout(req.timeoutMs) } : {}),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 2000);
    throw new AnalyticsQueryError(`ClickHouse ${req.label} failed: ${res.status} ${body}`, res.status, body);
  }
  return res;
}

export interface JsonAnswer<T> {
  meta: { name: string; type: string }[];
  data: T[];
}

/** Run a SELECT and read it as FORMAT JSON. */
export async function clickhouseJson<T>(req: ClickHouseRequest): Promise<JsonAnswer<T>> {
  const res = await clickhouseFetch({
    ...req,
    sql: `${req.sql}\nFORMAT JSON`,
    // Buffer the answer so an error mid-query is an HTTP error, not a broken JSON body.
    settings: { wait_end_of_query: 1, ...req.settings },
  });
  const json = (await res.json()) as Partial<JsonAnswer<T>>;
  return { meta: json.meta ?? [], data: json.data ?? [] };
}

/** Run a statement that returns nothing worth reading (DDL, INSERT ... SELECT, DELETE). */
export async function clickhouseExec(req: ClickHouseRequest): Promise<void> {
  const res = await clickhouseFetch({ ...req, settings: { wait_end_of_query: 1, ...req.settings } });
  await res.arrayBuffer();
}
