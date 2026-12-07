import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
let redisAvailable = true;
vi.mock('@/lib/cache/redis-cache', () => ({
  getRedis: () => (redisAvailable ? {
    set: async (key: string, value: unknown, opts: { nx?: boolean }) => {
      if (opts.nx && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    },
  } : null),
}));

import { isNewView } from '../views';

beforeEach(() => {
  store.clear();
  redisAvailable = true;
  vi.stubEnv('VISITOR_HASH_SECRET', 'test-secret');
});
afterEach(() => vi.unstubAllEnvs());

describe('isNewView', () => {
  it('counts the first load from a viewer and not the reloads', async () => {
    expect(await isNewView('r1', '198.51.100.2')).toBe(true);
    expect(await isNewView('r1', '198.51.100.2')).toBe(false);
  });

  it('counts each report and each viewer separately', async () => {
    expect(await isNewView('r1', '198.51.100.2')).toBe(true);
    expect(await isNewView('r2', '198.51.100.2')).toBe(true);
    expect(await isNewView('r1', '203.0.113.9')).toBe(true);
  });

  it('never stores the address', async () => {
    await isNewView('r1', '198.51.100.2');
    expect([...store.keys()].join()).not.toContain('198.51.100.2');
  });

  it('counts every load without Redis or an address', async () => {
    redisAvailable = false;
    expect(await isNewView('r1', '198.51.100.2')).toBe(true);
    expect(await isNewView('r1', '198.51.100.2')).toBe(true);
    redisAvailable = true;
    expect(await isNewView('r1', null)).toBe(true);
    expect(await isNewView('r1', null)).toBe(true);
  });
});
