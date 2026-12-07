/**
 * Selective deletes on Tinybird, for the rare paths that still need one (routine re-syncs commit a
 * version instead, see commits.ts). Tinybird runs three delete jobs at once and answers 429 past that,
 * so every delete counts first, takes one of DELETE_SLOTS Upstash slots, retries 429s with backoff,
 * and waits for the job to finish: appending while it is queued lets it delete the fresh rows.
 */
import type { Redis } from '@upstash/redis';
import { getRedis } from '@/lib/cache/redis-cache';
import { tinybirdDeleteToken, tinybirdHost } from './client';
import type { TinybirdDatasource } from './events';
import { sleep as realSleep } from '@/lib/utils/sleep';
import { log } from '@/lib/log';

const DELETE_SLOTS = 2;
const SLOT_KEY = 'tb:delete-slots';
/** How long a job may take before we give up on it (and the step fails and retries). */
const JOB_WAIT_MS = 5 * 60_000;
/** A slot outlives a crashed holder by this much at most. */
const SLOT_LEASE_MS = JOB_WAIT_MS + 60_000;
/** How long to wait for a free slot before failing the step so Inngest retries it later. */
const SLOT_WAIT_MS = 4 * 60_000;
const MAX_429_ATTEMPTS = 6;

const HOST = tinybirdHost;

export interface SlotStore {
  /** Take a slot for `token` if fewer than `limit` unexpired ones are held. */
  acquire(token: string, limit: number, leaseMs: number, nowMs: number): Promise<boolean>;
  release(token: string): Promise<void>;
}

/*
 * One sorted set: member = holder token, score = lease expiry. Expired holders are dropped before
 * counting, so a crashed holder frees its slot after SLOT_LEASE_MS. Atomic as a script.
 */
const ACQUIRE_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[2]) then
  redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
  redis.call('PEXPIRE', KEYS[1], ARGV[5])
  return 1
end
return 0`;

function redisSlotStore(redis: Pick<Redis, 'eval' | 'zrem'>): SlotStore {
  return {
    async acquire(token, limit, leaseMs, nowMs) {
      const got = await redis.eval(ACQUIRE_LUA, [SLOT_KEY], [String(nowMs), String(limit), String(nowMs + leaseMs), token, String(leaseMs)]);
      return Number(got) === 1;
    },
    async release(token) {
      await redis.zrem(SLOT_KEY, token);
    },
  };
}

export interface SlotOptions {
  limit?: number;
  leaseMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}


/**
 * Run `fn` while holding one of `limit` global slots. Polls for a slot with jittered backoff (1 s
 * growing to 10 s) and throws after maxWaitMs, so the caller's step retries rather than piling on.
 * A null store runs `fn` straight away.
 */
export async function withSlot<T>(store: SlotStore | null, fn: () => Promise<T>, opts: SlotOptions = {}): Promise<T> {
  if (!store) return fn();
  const { limit = DELETE_SLOTS, leaseMs = SLOT_LEASE_MS, maxWaitMs = SLOT_WAIT_MS, sleep = realSleep, now = Date.now, random = Math.random } = opts;
  const token = `${now()}-${random().toString(36).slice(2, 10)}`;
  const deadline = now() + maxWaitMs;
  let acquired = false;
  for (let wait = 1000; ; wait = Math.min(wait * 1.5, 10_000)) {
    try {
      acquired = await store.acquire(token, limit, leaseMs, now());
    } catch (e) {
      // Redis trouble: go ahead without a slot rather than block every delete.
      log.warn('delete slot unavailable, continuing without one', { detail: (e as Error)?.message });
      return fn();
    }
    if (acquired) break;
    if (now() >= deadline) throw new Error(`Tinybird delete: no free delete slot after ${Math.round(maxWaitMs / 1000)} s (${limit} in use)`);
    await sleep(wait / 2 + random() * wait);
  }
  try {
    return await fn();
  } finally {
    await store.release(token).catch(() => {});
  }
}

/** POST the delete, retrying 429 (Tinybird's delete-job limit) with exponential backoff and jitter. */
export async function postDelete(
  datasource: TinybirdDatasource,
  condition: string,
  deps: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
): Promise<string | null> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? realSleep;
  const random = deps.random ?? Math.random;
  for (let attempt = 1; ; attempt++) {
    const res = await f(`${HOST()}/v0/datasources/${datasource}/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tinybirdDeleteToken()}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ delete_condition: condition }),
    });
    if (res.status === 429 && attempt < MAX_429_ATTEMPTS) {
      const base = 2000 * 2 ** (attempt - 1);
      await sleep(base / 2 + random() * base);
      continue;
    }
    if (!res.ok) {
      throw new Error(`${datasource} delete failed: ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`);
    }
    const job = (await res.json()) as { id?: string; job_id?: string };
    return job.job_id ?? job.id ?? null;
  }
}

async function countRows(datasource: TinybirdDatasource, condition: string): Promise<number> {
  const q = `SELECT count() AS n FROM ${datasource} WHERE ${condition} FORMAT JSON`;
  const res = await fetch(`${HOST()}/v0/sql?${new URLSearchParams({ q })}`, { headers: { Authorization: `Bearer ${tinybirdDeleteToken()}` } });
  if (!res.ok) throw new Error(`${datasource} count failed: ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return Number(((await res.json()) as { data?: { n: number | string }[] }).data?.[0]?.n ?? 0);
}

async function waitForJob(datasource: TinybirdDatasource, jobId: string, condition: string): Promise<void> {
  const deadline = Date.now() + JOB_WAIT_MS;
  for (let wait = 1000; Date.now() < deadline; wait = Math.min(wait * 2, 15_000)) {
    await realSleep(wait);
    const job = await fetch(`${HOST()}/v0/jobs/${jobId}`, { headers: { Authorization: `Bearer ${tinybirdDeleteToken()}` } });
    if (!job.ok) continue;
    const { status, error } = (await job.json()) as { status: string; error?: string };
    if (status === 'done') return;
    if (status === 'error' || status === 'cancelled') throw new Error(`${datasource} delete ${status}: ${error ?? jobId}`);
  }
  // Appending now would race the job. Failing the step lets the retry look again: by then the job
  // has usually run, the slice is empty, and the write goes ahead.
  throw new Error(`${datasource} delete (${condition}) still queued after ${JOB_WAIT_MS / 60_000} minutes`);
}

/**
 * Delete the rows matching `condition` (built with sqlStr / sqlUuid) and wait for the job. Returns
 * false when there was nothing to delete, which costs one count and no job.
 */
export async function deleteRows(datasource: TinybirdDatasource, condition: string): Promise<boolean> {
  if ((await countRows(datasource, condition)) === 0) return false;
  const redis = getRedis();
  await withSlot(redis ? redisSlotStore(redis) : null, async () => {
    const jobId = await postDelete(datasource, condition);
    if (jobId) await waitForJob(datasource, jobId, condition);
  });
  return true;
}
