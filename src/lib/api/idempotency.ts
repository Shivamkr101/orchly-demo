// Idempotency-Key for POST, PATCH and DELETE: a client that retries after a timeout gets the first
// response back instead of creating the same prompts, competitors or agent run twice. Keys are scoped
// to the credential, so two customers never collide. Without Redis the header is accepted and ignored.
import { createHash } from 'crypto';
import { getRedis } from '@/lib/cache/redis-cache';
import { ApiError } from './errors';
import { log } from '@/lib/log';

const TTL_SECONDS = 24 * 60 * 60;
const RUNNING_TTL_SECONDS = 5 * 60;

type Stored =
  | { state: 'running'; fingerprint: string }
  | { state: 'done'; fingerprint: string; status: number; body: unknown };

export interface IdempotencyClaim {
  /** A stored response to replay instead of running the request. */
  replay?: { status: number; body: unknown };
  /** Store the outcome of a request that ran. */
  complete(status: number, body: unknown): Promise<void>;
  /** Release the key after a failure so a retry can run. */
  release(): Promise<void>;
}

const NOOP: IdempotencyClaim = { complete: async () => {}, release: async () => {} };

function validateKey(key: string): string {
  const k = key.trim();
  if (!k || k.length > 255 || !/^[\x21-\x7e]+$/.test(k)) {
    throw new ApiError('validation_error', 'Idempotency-Key must be 1 to 255 printable ASCII characters.');
  }
  return k;
}

/**
 * Stripe's contract: a repeat with the same key and body within 24 hours replays the stored response
 * with `Idempotent-Replayed: true`; a different body, or a repeat while the first is running, is a 409
 * `idempotency_conflict`; 5xx responses are not stored, so a retry runs again.
 */
export async function claimIdempotency(scope: string, rawKey: string, fingerprintOf: unknown): Promise<IdempotencyClaim> {
  const key = validateKey(rawKey);
  const redis = getRedis();
  if (!redis) return NOOP;

  const rkey = `orchly:api:idem:${scope}:${createHash('sha256').update(key).digest('hex').slice(0, 40)}`;
  const fingerprint = createHash('sha256').update(JSON.stringify(fingerprintOf ?? null)).digest('hex');

  try {
    const claimed = await redis.set(rkey, { state: 'running', fingerprint } satisfies Stored, { nx: true, ex: RUNNING_TTL_SECONDS });
    if (claimed !== 'OK') {
      const prior = await redis.get<Stored>(rkey);
      if (prior && prior.fingerprint !== fingerprint) {
        throw new ApiError('idempotency_conflict', 'This Idempotency-Key was already used with a different request.');
      }
      if (prior?.state === 'done') return { ...NOOP, replay: { status: prior.status, body: prior.body } };
      throw new ApiError('idempotency_conflict', 'A request with this Idempotency-Key is still in progress. Retry shortly.');
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    log.warn('idempotency unavailable, running without it', { detail: (e as Error)?.message });
    return NOOP;
  }

  return {
    complete: async (status, body) => {
      if (status >= 500) return void redis.del(rkey).catch(() => {});
      await redis.set(rkey, { state: 'done', fingerprint, status, body } satisfies Stored, { ex: TTL_SECONDS }).catch(() => {});
    },
    release: async () => {
      await redis.del(rkey).catch(() => {});
    },
  };
}
