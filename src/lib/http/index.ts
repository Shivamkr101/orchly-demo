/**
 * JSON over HTTP for the app's own API routes. A failed answer becomes an HttpError carrying the
 * route's `error` text and the status; the query client reads the status to skip retrying a 4xx
 * (src/app/providers.tsx).
 */

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * The sentence a failed route sent: `{ error: { code, message } }` (CONTRIBUTING.md), or the older
 * `{ error, message }` and `{ error: '...' }` shapes, where a top-level message beats a bare code.
 */
export function errorText(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { error, message } = body as { error?: unknown; message?: unknown };
  const nested = error && typeof error === 'object' ? text((error as { message?: unknown }).message) : null;
  return nested ?? text(message) ?? text(error);
}

async function failure(res: Response): Promise<HttpError> {
  const body: unknown = await res.json().catch(() => null);
  return new HttpError(errorText(body) ?? `Request failed (${res.status})`, res.status);
}

/** GET a JSON answer. `fresh` skips the browser's HTTP cache. */
export async function getJson<T>(url: string, opts: { signal?: AbortSignal; fresh?: boolean } = {}): Promise<T> {
  const res = await fetch(url, { signal: opts.signal, ...(opts.fresh ? { cache: 'no-store' as const } : {}) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

/** Send a JSON body (POST unless told otherwise) and read the JSON answer. */
export async function sendJson<T = unknown>(url: string, body: unknown, opts: { method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(url, {
    method: opts.method ?? 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!res.ok) throw await failure(res);
  return (await res.json().catch(() => null)) as T;
}
