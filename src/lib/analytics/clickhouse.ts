/**
 * ClickHouse implementation of the analytics adapter, for Docker self-hosts. Endpoints are
 * rendered with renderPipe() and run as one SELECT; ingest is INSERT ... FORMAT JSONEachRow; deletes
 * are lightweight DELETEs. The schema comes from the generated migration (clickhouse-migrate.ts) and
 * the scheduled copy pipes run as Inngest jobs (copies.ts). Everything goes over HTTP with fetch.
 */
import type { IngestOptions, IngestResult } from '@/lib/tinybird/client';
import type { AnalyticsAdapter, AnalyticsDatasource, QueryOptions } from './adapter';
import {
  chIdent,
  clickhouseExec,
  clickhouseJson,
  type ClickHouseRequest,
  type Settings,
} from './clickhouse-http';
import { AnalyticsQueryError } from './errors';
import type { PipeParams } from './params';
import type { PipeName } from './pipe-registry.generated';

/** The same bound on a stuck read as the Tinybird adapter's pipe timeout. */
const QUERY_TIMEOUT_MS = Number(process.env.CLICKHOUSE_QUERY_TIMEOUT_MS ?? 12_000);
/** A delete is synchronous here; give it as long as the Tinybird path waits for its job. */
const DELETE_TIMEOUT_MS = 5 * 60_000;
const INGEST_TIMEOUT_MS = 2 * 60_000;

/*
 * Endpoint reads answer as Tinybird's pipe API does: 64-bit integers as JSON numbers, not strings.
 * readonly=2 because a rendered pipe is only ever a SELECT.
 */
const READ_SETTINGS: Settings = { readonly: 2, output_format_json_quote_64bit_integers: 0 };

/*
 * The Events API accepts what JSONEachRow would refuse by default: unknown keys are ignored, nulls
 * and missing keys take the column default, and DateTime takes ISO strings as well as
 * 'YYYY-MM-DD HH:MM:SS'. These settings make an insert accept the same rows.
 */
const INSERT_SETTINGS: Settings = {
  date_time_input_format: 'best_effort',
  input_format_skip_unknown_fields: 1,
  input_format_null_as_default: 1,
  input_format_defaults_for_omitted_fields: 1,
  input_format_json_read_numbers_as_strings: 1,
  input_format_json_read_objects_as_strings: 1,
  input_format_json_read_arrays_as_strings: 1,
  async_insert: 0,
};

/** One request per batch, cut on bytes and rows like the Events API client. */
const MAX_BATCH_BYTES = 16 * 1024 * 1024;
const MAX_BATCH_ROWS = 50_000;

const isTransient = (e: unknown) =>
  !(e instanceof AnalyticsQueryError) || e.status === undefined || e.status === 429 || e.status >= 502;

async function queryClickHouse<T>(pipe: PipeName, params: PipeParams, options: QueryOptions = {}): Promise<T[]> {
  // Loaded on first use: the compiled pipes are ~600 KB that a Tinybird install never needs.
  const { renderPipe } = await import('./render');
  // A missing or badly typed parameter throws PipeParamError here, before any request (Tinybird's 400).
  const { sql } = renderPipe(pipe, params);
  const timeoutMs = options.timeoutMs ?? QUERY_TIMEOUT_MS;
  const attempts = options.retry === false ? 1 : 2;
  const req: ClickHouseRequest = {
    sql,
    label: `pipe ${pipe}`,
    timeoutMs,
    settings: { ...READ_SETTINGS, ...(timeoutMs > 0 ? { max_execution_time: Math.ceil(timeoutMs / 1000) } : {}) },
  };
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return (await clickhouseJson<T>(req)).data;
    } catch (err) {
      lastErr = err;
      if (!isTransient(err)) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`ClickHouse pipe ${pipe} failed`);
}

async function ingestClickHouse<T extends object>(datasource: AnalyticsDatasource, rows: T[], options: IngestOptions = {}): Promise<IngestResult> {
  void options; // A synchronous INSERT is readable once it returns, which is what `wait` asks for.
  if (!rows.length) return { successful_rows: 0, quarantined_rows: 0 };
  let batch: string[] = [];
  let bytes = 0;
  let written = 0;
  const flush = async () => {
    if (!batch.length) return;
    await clickhouseExec({
      sql: `INSERT INTO ${chIdent(datasource)} FORMAT JSONEachRow`,
      body: batch.join('\n'),
      settings: INSERT_SETTINGS,
      timeoutMs: INGEST_TIMEOUT_MS,
      label: `insert into ${datasource}`,
    });
    written += batch.length;
    batch = [];
    bytes = 0;
  };
  for (const row of rows) {
    const line = JSON.stringify(row);
    if (batch.length && (bytes + line.length + 1 > MAX_BATCH_BYTES || batch.length >= MAX_BATCH_ROWS)) await flush();
    batch.push(line);
    bytes += line.length + 1;
  }
  await flush();
  // An insert is all or nothing: a bad row fails the request, so nothing is ever quarantined.
  return { successful_rows: written, quarantined_rows: 0 };
}

/** Lightweight DELETE is refused by a few table setups (projections, old servers); a mutation is not. */
const lightweightUnsupported = (e: unknown) =>
  e instanceof AnalyticsQueryError && /NOT_IMPLEMENTED|SUPPORT_IS_DISABLED|lightweight/i.test(e.body ?? '');

/**
 * Same contract as the Tinybird delete helper: count first and return false when nothing matches,
 * otherwise delete and return only once the rows are gone, so an append that follows is never
 * deleted with them. Lightweight deletes are synchronous (lightweight_deletes_sync=2), so there is
 * no job to poll and no shared delete slot to take.
 */
async function deleteClickHouse(datasource: AnalyticsDatasource, condition: string): Promise<boolean> {
  const table = chIdent(datasource);
  const { data } = await clickhouseJson<{ n: number | string }>({
    sql: `SELECT count() AS n FROM ${table} WHERE ${condition}`,
    label: `count in ${datasource}`,
    settings: { readonly: 2 },
    timeoutMs: QUERY_TIMEOUT_MS * 5,
  });
  if (Number(data[0]?.n ?? 0) === 0) return false;
  try {
    await clickhouseExec({
      sql: `DELETE FROM ${table} WHERE ${condition}`,
      label: `delete from ${datasource}`,
      settings: { lightweight_deletes_sync: 2 },
      timeoutMs: DELETE_TIMEOUT_MS,
    });
  } catch (e) {
    if (!lightweightUnsupported(e)) throw e;
    await clickhouseExec({
      sql: `ALTER TABLE ${table} DELETE WHERE ${condition}`,
      label: `delete from ${datasource}`,
      settings: { mutations_sync: 2 },
      timeoutMs: DELETE_TIMEOUT_MS,
    });
  }
  return true;
}

async function pingClickHouse(timeoutMs: number): Promise<void> {
  await clickhouseJson({ sql: 'SELECT 1 AS ok', label: 'ping', timeoutMs, settings: { readonly: 2 } });
}

export const clickhouseAnalytics: AnalyticsAdapter = {
  backend: 'clickhouse',
  query: queryClickHouse,
  ingest: ingestClickHouse,
  deleteRows: deleteClickHouse,
  ping: pingClickHouse,
};
