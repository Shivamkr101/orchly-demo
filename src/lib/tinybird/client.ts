import type { TinybirdDatasource } from './events';

/**
 * Minimal Tinybird client for Forward (us-east aws workspace "Orchly").
 *
 * One token per job, never an admin fallback at runtime (docs/platform/tinybird-tokens.md lists the scopes):
 *   TINYBIRD_INGEST_TOKEN   Events API append (ingest() below).
 *   TINYBIRD_READ_TOKEN     endpoint pipe reads (src/lib/tinybird/query.ts, site-health tb-endpoints).
 *   TINYBIRD_DELETE_TOKEN   selective row deletes plus the /v0/sql count that decides whether a delete
 *                           is needed. Only the delete helpers use it (tinybirdDeleteToken()).
 *   TINYBIRD_ADMIN_TOKEN    scripts/ only. Application code must not read it.
 *   TINYBIRD_HOST           e.g. https://api.us-east.aws.tinybird.co. Required: no default.
 *
 * Application code reaches these through the analytics adapter (src/lib/analytics), never directly.
 */

/** The workspace's API host. Never guessed: a wrong default would send data to someone else's workspace. */
export function tinybirdHost(): string {
  const host = process.env.TINYBIRD_HOST?.trim();
  if (!host) throw new Error('TINYBIRD_HOST not configured');
  return host.replace(/\/+$/, '');
}

const HOST = tinybirdHost;

function requiredToken(name: 'TINYBIRD_INGEST_TOKEN' | 'TINYBIRD_READ_TOKEN' | 'TINYBIRD_DELETE_TOKEN'): string {
  const token = process.env[name];
  if (!token) throw new Error(`${name} not configured`);
  return token;
}

/** Append-only token for the Events API. */
const tinybirdIngestToken = () => requiredToken('TINYBIRD_INGEST_TOKEN');

/** Pipe-read token (the static `dashboard_read` token: PIPES:READ on the endpoints). */
export const tinybirdReadToken = () => requiredToken('TINYBIRD_READ_TOKEN');

/**
 * Token for selective deletes (POST /v0/datasources/<ds>/delete, which needs DATASOURCES:CREATE on the
 * datasource), the /v0/sql count run before one, and polling the delete job. Use it ONLY in delete
 * helpers: it can remove rows, so nothing else should hold it.
 */
export const tinybirdDeleteToken = () => requiredToken('TINYBIRD_DELETE_TOKEN');

export interface IngestResult { successful_rows: number; quarantined_rows: number }

/**
 * Batching limits for the Events API. Tinybird rejects a request body over ~10MB, and a single day of
 * search/analytics facts for a large site is hundreds of MB, so a whole day can never go in one POST.
 * Batches are cut on BOTH byte size and row count, whichever hits first. Boundaries are deterministic
 * for a given row order, so an Inngest retry re-posts identical payloads and the Events API's ~5h
 * dedup still applies.
 */
const MAX_BATCH_BYTES = 8 * 1024 * 1024; // headroom under Tinybird's ~10MB body cap
const MAX_BATCH_ROWS = 10_000;

async function postNdjson(datasource: TinybirdDatasource, body: string, token: string, wait: boolean): Promise<IngestResult> {
  const res = await fetch(`${HOST()}/v0/events?name=${datasource}&wait=${wait}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-ndjson' },
    body,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Tinybird ingest ${datasource} failed: ${res.status} ${text}`);
  }
  return (await res.json()) as IngestResult;
}

export interface IngestOptions {
  /**
   * Answer only once the rows are written (Events API `wait=true`), not when they are buffered. The
   * GSC and GA4 syncs use it: they commit a day in slice_commits after its rows, and readers switch
   * to the committed version at once, so the rows must be readable before the commit is.
   */
  wait?: boolean;
}

/**
 * Append rows to a Tinybird datasource as NDJSON, split into batches that fit the Events API body
 * limit. Safe to call with [] (no-op). Batches are POSTed sequentially so a big backfill day can't
 * open dozens of concurrent connections; small payloads (the common case) are still a single request.
 * Retries are the caller's responsibility.
 */
export async function ingest<T extends object>(
  datasource: TinybirdDatasource,
  rows: T[],
  options: IngestOptions = {},
): Promise<IngestResult> {
  if (!rows.length) return { successful_rows: 0, quarantined_rows: 0 };
  const token = tinybirdIngestToken();

  const total: IngestResult = { successful_rows: 0, quarantined_rows: 0 };
  let batch: string[] = [];
  let bytes = 0;

  const flush = async () => {
    if (!batch.length) return;
    const res = await postNdjson(datasource, batch.join('\n'), token, options.wait ?? false);
    total.successful_rows += res.successful_rows ?? 0;
    total.quarantined_rows += res.quarantined_rows ?? 0;
    batch = [];
    bytes = 0;
  };

  for (const row of rows) {
    const line = JSON.stringify(row);
    // Cut BEFORE adding when this line would push the batch past a limit (a single line larger than
    // the cap still goes out on its own — nothing else we can do, and Tinybird will report it).
    if (batch.length && (bytes + line.length + 1 > MAX_BATCH_BYTES || batch.length >= MAX_BATCH_ROWS)) {
      await flush();
    }
    batch.push(line);
    bytes += line.length + 1;
  }
  await flush();

  return total;
}

/**
 * Liveness for the health route: the cheapest query Tinybird answers, with the read token. Lives here
 * because this module is the one place allowed to call /v0/sql (tinybird tenancy test).
 */
export async function pingTinybird(timeoutMs: number): Promise<void> {
  const res = await fetch(`${HOST()}/v0/sql?q=${encodeURIComponent('SELECT 1 FORMAT JSON')}`, {
    headers: { Authorization: `Bearer ${tinybirdReadToken()}` },
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
