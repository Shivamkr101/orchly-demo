import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeRedis } from './fake-redis';

const redis = fakeRedis();
const ctorOpts: unknown[] = [];

vi.mock('@upstash/redis', () => ({
  Redis: class {
    constructor(opts: unknown) {
      ctorOpts.push(opts);
      return redis as never;
    }
  },
}));
// Outside a request after() throws, exactly as in Inngest and scripts.
vi.mock('next/server', () => ({ after: () => { throw new Error('outside a request scope'); } }));

process.env.UPSTASH_REDIS_REST_URL = 'https://example.upstash.io';
process.env.UPSTASH_REDIS_REST_TOKEN = 'token';

const cache = await import('../redis-cache');
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  redis.kv.clear();
  redis.calls.length = 0;
});

describe('redis client', () => {
  it('is built with auto-pipelining on', () => {
    cache.getRedis();
    expect(ctorOpts[0]).toMatchObject({ enableAutoPipelining: true });
  });
});

describe('data versions', () => {
  it('are per domain', async () => {
    await cache.bumpDataVersion('ws-a', 'organic');
    expect(redis.kv.get('dv:ws-a:organic')).toBe(1);
    expect(redis.kv.has('dv:ws-a:shopping')).toBe(false);
  });

  it('share one GET between parallel readers', async () => {
    redis.kv.set('dv:ws-b:visibility', 7);
    const got = await Promise.all(Array.from({ length: 6 }, () => cache.getDataVersion('ws-b', 'visibility')));
    expect(got).toEqual(Array(6).fill('7'));
    expect(redis.calls.filter((c) => c === 'get')).toHaveLength(1);
  });

  it('reads several domains with one MGET', async () => {
    redis.kv.set('dv:ws-c:traffic', 3);
    const v = await cache.getDataVersions('ws-c', ['traffic', 'pages']);
    expect(v).toEqual({ traffic: '3', pages: '0' });
    expect(redis.calls).toEqual(['mget']);
  });
});

describe('withViewCache', () => {
  const base = { workspaceId: 'ws-v', domain: 'traffic' as const, view: 'test-view' };

  it('computes once for concurrent misses, then serves the hit', async () => {
    const compute = vi.fn(async () => ({ rows: [1, 2] }));
    const [a, b] = await Promise.all([
      cache.withViewCache({ ...base, params: { from: '2026-09-01' }, compute }),
      cache.withViewCache({ ...base, params: { from: '2026-09-01' }, compute }),
    ]);
    expect(a).toEqual({ rows: [1, 2] });
    expect(b).toBe(a);
    expect(compute).toHaveBeenCalledTimes(1);
    await flush();
    const hit = await cache.withViewCache({ ...base, params: { from: '2026-09-01' }, compute });
    expect(hit).toEqual({ rows: [1, 2] });
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('keys on params regardless of key order and array order', () => {
    expect(cache.hashParams({ a: 1, b: ['x', 'y'] })).toBe(cache.hashParams({ b: ['y', 'x'], a: 1 }));
    expect(cache.hashParams({ a: 1 })).not.toBe(cache.hashParams({ a: 2 }));
  });

  it('retires cached views when the domain version is bumped', async () => {
    let n = 0;
    const compute = async () => ({ n: ++n });
    await cache.withViewCache({ ...base, workspaceId: 'ws-bump', params: {}, compute });
    await flush();
    expect((await cache.withViewCache({ ...base, workspaceId: 'ws-bump', params: {}, compute })).n).toBe(1);
    await cache.bumpDataVersion('ws-bump', 'traffic');
    expect((await cache.withViewCache({ ...base, workspaceId: 'ws-bump', params: {}, compute })).n).toBe(2);
  });

  it('bypass skips the read but still writes', async () => {
    let n = 0;
    const compute = async () => ({ n: ++n });
    await cache.withViewCache({ ...base, workspaceId: 'ws-bp', params: {}, compute });
    await flush();
    expect((await cache.withViewCache({ ...base, workspaceId: 'ws-bp', params: {}, bypass: true, compute })).n).toBe(2);
    await flush();
    expect((await cache.withViewCache({ ...base, workspaceId: 'ws-bp', params: {}, compute })).n).toBe(2);
  });
});

describe('withCache', () => {
  it('still writes when after() is unavailable', async () => {
    await cache.withCache('k1', 60, async () => 'v');
    await flush();
    expect(redis.kv.get('k1')).toBe('v');
  });
});
