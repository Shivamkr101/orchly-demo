/**
 * Time bounds for every Bright Data request. Without one, a connection Bright Data never answers
 * holds the job until the platform kills the function, which writes no execution row and lets the
 * retry buy the scrape again. A timeout is an ordinary error that the caller stores.
 */
import { errorMessage } from '@/lib/errors';

/** A synchronous /scrape: Bright Data answers or queues a snapshot well inside this. */
export const BRIGHTDATA_SCRAPE_TIMEOUT_MS = 180_000;

/** A trigger or a snapshot read: small requests that answer at once. */
export const BRIGHTDATA_REQUEST_TIMEOUT_MS = 60_000;

/** Whether a caught fetch error is the AbortSignal.timeout firing. */
export function isTimeout(error: unknown): boolean {
  // Read by name: the abort reason is a DOMException, which is not an Error on every runtime.
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'TimeoutError';
}

/**
 * The message for a failed Bright Data request. A timeout says which request and how long it was
 * given, so a stored failure reads as "Bright Data did not answer" rather than a bare abort.
 */
export function brightdataErrorMessage(what: string, error: unknown, timeoutMs: number): string {
  if (isTimeout(error)) return `${what} timed out: Bright Data did not answer within ${Math.round(timeoutMs / 1000)}s`;
  return errorMessage(error);
}
