/**
 * Tinybird implementation of the analytics adapter: endpoint reads through the pipe API with the
 * read token, ingest through the Events API, deletes through the delete helpers. Tinybird renders
 * and runs the pipes itself, so nothing here needs renderPipe().
 */
import { ingest, pingTinybird, tinybirdHost, tinybirdReadToken } from '@/lib/tinybird/client';
import { deleteRows } from '@/lib/tinybird/delete';
import type { AnalyticsAdapter, QueryOptions } from './adapter';
import { AnalyticsQueryError } from './errors';
import { toWireParams, type PipeParams } from './params';

const HOST = tinybirdHost;

// Pipes compute in single-digit ms; this bounds tail latency (network/stalls) so one stuck pipe
// can't freeze a whole dashboard route.
const PIPE_TIMEOUT_MS = Number(process.env.TINYBIRD_PIPE_TIMEOUT_MS ?? 12_000);

/*
 * Past this many characters of query string the params go in a POST body instead. A tag filter can
 * carry hundreds of prompt ids (37 chars each) and some proxies cap URLs near 8 KB. Tinybird reads
 * form-encoded POST bodies exactly like query strings (verified with 600 ids).
 */
const MAX_GET_QUERY_CHARS = 6_000;

/**
 * One endpoint read. A hard timeout, so a stalled pipe can't hang the route, and one retry on a
 * transient failure (network error / 429 / 5xx); a 4xx (bad params) is not retried. `keepalive`
 * reuses the connection pool so a dashboard's parallel fan-out shares sockets to Tinybird.
 */
async function queryTinybird<T>(pipe: string, params: PipeParams, options: QueryOptions = {}): Promise<T[]> {
  const token = tinybirdReadToken();
  const qs = new URLSearchParams(toWireParams(params)).toString();
  const usePost = qs.length > MAX_GET_QUERY_CHARS;
  const url = `${HOST()}/v0/pipes/${pipe}.json${usePost ? '' : `?${qs}`}`;
  const timeoutMs = options.timeoutMs ?? PIPE_TIMEOUT_MS;
  const attempts = options.retry === false ? 1 : 2;

  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...(usePost
          ? { method: 'POST', body: qs, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' } }
          : { headers: { Authorization: `Bearer ${token}` } }),
        keepalive: true,
        cache: 'no-store',
        ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new AnalyticsQueryError(`Tinybird pipe ${pipe} failed: ${res.status} ${body}`, res.status, body);
        // Retry transient statuses once; surface client errors immediately.
        if ((res.status === 429 || res.status >= 500) && attempt < attempts - 1) {
          lastErr = err;
          continue;
        }
        throw err;
      }
      const json = (await res.json()) as { data?: T[] };
      return json.data ?? [];
    } catch (err) {
      lastErr = err;
      // Retry network/timeout errors once; give up on the last attempt.
      if (attempt === attempts - 1) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Tinybird pipe ${pipe} failed`);
}

export const tinybirdAnalytics: AnalyticsAdapter = {
  backend: 'tinybird',
  query: queryTinybird,
  ingest,
  deleteRows,
  ping: pingTinybird,
};
