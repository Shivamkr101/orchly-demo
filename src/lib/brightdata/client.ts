/**
 * The one Bright Data Datasets API client, so the key, time bounds, error text and parsing are written
 * once for every caller. A /scrape answers with records or, past Bright Data's synchronous window,
 * a snapshot id to read later; records arrive as a JSON array, an object or JSON lines by dataset.
 * API: https://docs.brightdata.com/datasets/scrapers/scrapers-library/api-reference
 */
import { BRIGHTDATA_REQUEST_TIMEOUT_MS, BRIGHTDATA_SCRAPE_TIMEOUT_MS, brightdataErrorMessage } from './timeouts';

const API = 'https://api.brightdata.com/datasets/v3';

export class BrightDataError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
  ) {
    super(message);
    this.name = 'BrightDataError';
  }
}

export type ScrapeResult<T> = { kind: 'records'; records: T[] } | { kind: 'snapshot'; snapshotId: string };

function apiKey(): string {
  const key = process.env.BRIGHTDATA_API_KEY?.trim();
  if (!key) throw new BrightDataError('BRIGHTDATA_API_KEY is not set', null);
  return key;
}

/** One request with the key, a time bound and Bright Data's error text on failure. */
async function request(what: string, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new BrightDataError(brightdataErrorMessage(what, error, timeoutMs), null);
  }
  return res;
}

async function failure(what: string, res: Response): Promise<BrightDataError> {
  const body = (await res.text().catch(() => '')).slice(0, 500);
  return new BrightDataError(`${what} failed: HTTP ${res.status}${body ? ` - ${body}` : ''}`, res.status);
}

export interface ParsedBody<T> {
  records: T[];
  /** Set when Bright Data queued the collection instead of answering with it. */
  snapshotId?: string;
  /** Bright Data says the snapshot is still being collected. */
  pending?: boolean;
}

/** A response body in any of the shapes Bright Data sends. Lines that are not JSON are skipped. */
export function parseBody<T>(text: string): ParsedBody<T> {
  const trimmed = text.trim();
  if (!trimmed) return { records: [] };
  try {
    const data: unknown = JSON.parse(trimmed);
    if (Array.isArray(data)) return { records: data as T[] };
    const obj = data as { snapshot_id?: unknown; status?: unknown; message?: unknown };
    if (obj.status === 'running' || obj.status === 'pending' || obj.status === 'building') return { records: [], pending: true };
    if (typeof obj.snapshot_id === 'string' && (obj.message !== undefined || Object.keys(obj).length <= 2)) {
      return { records: [], snapshotId: obj.snapshot_id };
    }
    return { records: [data as T] };
  } catch {
    // JSON lines: one record per line.
    const records: T[] = [];
    for (const line of trimmed.split('\n')) {
      try {
        records.push(JSON.parse(line) as T);
      } catch {
        // A blank or broken line carries no record.
      }
    }
    return { records };
  }
}

/**
 * Collect `input` with a dataset. `query` adds dataset options (type, discover_by, format). The
 * answer is the records, or the snapshot to read with readSnapshot when Bright Data queued it.
 */
export async function scrapeDataset<T>(opts: {
  what: string;
  datasetId: string;
  input: unknown[];
  query?: Record<string, string>;
  timeoutMs?: number;
}): Promise<ScrapeResult<T>> {
  const params = new URLSearchParams({ dataset_id: opts.datasetId, notify: 'false', include_errors: 'true', ...opts.query });
  const timeoutMs = opts.timeoutMs ?? BRIGHTDATA_SCRAPE_TIMEOUT_MS;
  const res = await request(opts.what, `${API}/scrape?${params}`, { method: 'POST', body: JSON.stringify({ input: opts.input }) }, timeoutMs);
  if (!res.ok && res.status !== 202) throw await failure(opts.what, res);

  let parsed: ParsedBody<T>;
  try {
    parsed = parseBody<T>(await res.text());
  } catch (error) {
    throw new BrightDataError(brightdataErrorMessage(opts.what, error, timeoutMs), null);
  }
  if (parsed.snapshotId) return { kind: 'snapshot', snapshotId: parsed.snapshotId };
  return { kind: 'records', records: parsed.records };
}

type ZoneBody = { zone: string; url: string; format: string; data_format?: string };

/** A request through a Bright Data zone (/request), such as the SERP API or Web Unlocker. */
export async function zoneFetch(what: string, body: ZoneBody, timeoutMs = BRIGHTDATA_SCRAPE_TIMEOUT_MS): Promise<Response> {
  const res = await request(what, 'https://api.brightdata.com/request', { method: 'POST', body: JSON.stringify(body) }, timeoutMs);
  if (!res.ok) throw await failure(what, res);
  return res;
}

/** A zone request's parsed JSON answer. */
export async function zoneRequest<T>(what: string, body: ZoneBody): Promise<T> {
  return (await (await zoneFetch(what, body)).json()) as T;
}

/** A snapshot's records, or null while Bright Data is still collecting it. */
export async function readSnapshot<T>(what: string, snapshotId: string): Promise<T[] | null> {
  const res = await request(what, `${API}/snapshot/${encodeURIComponent(snapshotId)}?format=json`, { method: 'GET' }, BRIGHTDATA_REQUEST_TIMEOUT_MS);
  // 202 and 404 both mean "not ready yet" for a snapshot that exists.
  if (res.status === 202 || res.status === 404) return null;
  if (!res.ok) throw await failure(what, res);
  const parsed = parseBody<T>(await res.text());
  return parsed.pending || parsed.snapshotId ? null : parsed.records;
}
