/**
 * The one retry for outgoing HTTP calls. Sends again while the answer is a transient failure,
 * waiting twice as long each time, or as long as Retry-After asks. Only for calls that are safe to
 * repeat: reads, and writes the vendor deduplicates.
 */
import { sleep } from '@/lib/utils/sleep';

export interface RetryOptions {
  /** Statuses worth sending again. Default: 429 and every 5xx. */
  retryOn?: (status: number) => boolean;
  /** Sends after the first. Default 4. */
  retries?: number;
  /** The first wait; each later one doubles. Default 1s. */
  baseDelayMs?: number;
  /** A Retry-After longer than this ends the retries, and the last answer is returned. Default 30s. */
  maxDelayMs?: number;
}

const transient = (status: number) => status === 429 || status >= 500;

/** Seconds or an HTTP date, as Retry-After allows; null when absent or unreadable. */
function retryAfterMs(res: Response): number | null {
  const value = res.headers.get('retry-after');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/** The first answer that is not a transient failure, or the last one when the retries run out. */
export async function fetchWithRetry(send: () => Promise<Response>, opts: RetryOptions = {}): Promise<Response> {
  const { retryOn = transient, retries = 4, baseDelayMs = 1000, maxDelayMs = 30_000 } = opts;
  let res = await send();
  for (let attempt = 0; attempt < retries && retryOn(res.status); attempt++) {
    const wait = retryAfterMs(res) ?? baseDelayMs * 2 ** attempt;
    if (wait > maxDelayMs) break;
    await res.body?.cancel().catch(() => {
      // Already read or closed: nothing to release.
    });
    await sleep(wait);
    res = await send();
  }
  return res;
}
