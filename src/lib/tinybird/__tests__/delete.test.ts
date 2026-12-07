import { afterEach, describe, expect, it, vi } from 'vitest';
import { postDelete, withSlot, type SlotStore } from '../delete';

/** The Lua script's semantics in memory: holders with a lease expiry, expired ones dropped first. */
function memoryStore() {
  const held = new Map<string, number>();
  const store: SlotStore & { held: Map<string, number> } = {
    held,
    async acquire(token, limit, leaseMs, nowMs) {
      for (const [t, exp] of held) if (exp <= nowMs) held.delete(t);
      if (held.size >= limit) return false;
      held.set(token, nowMs + leaseMs);
      return true;
    },
    async release(token) {
      held.delete(token);
    },
  };
  return store;
}

/** A clock that only moves when the code under test sleeps. */
function fakeClock() {
  let t = 1_000_000;
  let r = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => { t += ms; },
    random: () => ((r = (r * 9301 + 49297) % 233280) / 233280),
  };
}

describe('withSlot', () => {
  it('never lets more than the limit run at once', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    let running = 0;
    let peak = 0;
    const job = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    };
    // Real timers for the jobs, a fake clock for waiting on a slot: waiters spin until a slot frees.
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 2)));
    await Promise.all(Array.from({ length: 6 }, () => withSlot(store, job, { limit: 2, now: clock.now, sleep, random: clock.random, maxWaitMs: 60_000 })));
    expect(peak).toBe(2);
    expect(store.held.size).toBe(0);
  });

  it('gives up after maxWaitMs so the step retries later, and never runs the job', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    await store.acquire('a', 2, 600_000, clock.now());
    await store.acquire('b', 2, 600_000, clock.now());
    const job = vi.fn(async () => 'x');
    await expect(withSlot(store, job, { limit: 2, maxWaitMs: 30_000, ...clock })).rejects.toThrow(/no free delete slot/);
    expect(job).not.toHaveBeenCalled();
  });

  it('reclaims a slot whose holder crashed once its lease runs out', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    await store.acquire('crashed-1', 2, 10_000, clock.now());
    await store.acquire('crashed-2', 2, 10_000, clock.now());
    await expect(withSlot(store, async () => 'ran', { limit: 2, maxWaitMs: 60_000, ...clock })).resolves.toBe('ran');
  });

  it('releases the slot when the job throws', async () => {
    const store = memoryStore();
    await expect(withSlot(store, async () => { throw new Error('boom'); }, { limit: 2, ...fakeClock() })).rejects.toThrow('boom');
    expect(store.held.size).toBe(0);
  });

  it('runs straight away without a store, or when the store errors', async () => {
    await expect(withSlot(null, async () => 1)).resolves.toBe(1);
    const broken: SlotStore = { acquire: async () => { throw new Error('redis down'); }, release: async () => {} };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(withSlot(broken, async () => 2)).resolves.toBe(2);
    warn.mockRestore();
  });
});

describe('postDelete', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('backs off on 429 and returns the job id once Tinybird accepts', async () => {
    vi.stubEnv('TINYBIRD_DELETE_TOKEN', 'test-token');
    vi.stubEnv('TINYBIRD_HOST', 'https://tb.example.com');
    const statuses = [429, 429, 200];
    const f = vi.fn(async () => {
      const status = statuses.shift()!;
      return new Response(status === 200 ? JSON.stringify({ job_id: 'j1' }) : 'too many', { status });
    });
    const waits: number[] = [];
    const id = await postDelete('audit_url_snapshots', "crawl_id = 1", { fetch: f as unknown as typeof fetch, sleep: async (ms) => { waits.push(ms); }, random: () => 0.5 });
    expect(id).toBe('j1');
    expect(f).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([2000, 4000]); // exponential, jitter centred
  });

  it('gives up after repeated 429s and on other errors', async () => {
    vi.stubEnv('TINYBIRD_DELETE_TOKEN', 'test-token');
    vi.stubEnv('TINYBIRD_HOST', 'https://tb.example.com');
    const always429 = vi.fn(async () => new Response('slow down', { status: 429 }));
    await expect(postDelete('audit_url_snapshots', 'x', { fetch: always429 as unknown as typeof fetch, sleep: async () => {} })).rejects.toThrow(/429/);
    expect(always429).toHaveBeenCalledTimes(6);
    const bad = vi.fn(async () => new Response('nope', { status: 403 }));
    await expect(postDelete('audit_url_snapshots', 'x', { fetch: bad as unknown as typeof fetch, sleep: async () => {} })).rejects.toThrow(/403/);
    expect(bad).toHaveBeenCalledTimes(1);
  });
});
