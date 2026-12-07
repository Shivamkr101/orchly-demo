import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Without Upstash the limiter must still limit (fail closed), from memory, per user and per
 * workspace. The Redis path is the library's; what is ours is the fallback and the wiring.
 */
vi.mock('@/lib/cache/redis-cache', () => ({ getRedis: () => null }));

import { checkSpendLimit, durationMs, limitSpend, limitWindow, localSlidingWindow, spendLimitMessage, spendLimitResponse, SPEND_LIMITS, __resetLocalSpendLimits } from '../spend';

beforeEach(() => __resetLocalSpendLimits());
afterEach(() => vi.useRealTimers());

describe('spend limiter without Redis', () => {
  it('limits per user, then lets the window slide', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-29T12:00:00Z'));
    const n = SPEND_LIMITS.image.user[0];
    for (let i = 0; i < n; i++) expect((await checkSpendLimit('image', { userId: 'u1', workspaceId: `w${i}` })).ok).toBe(true);
    const refused = await checkSpendLimit('image', { userId: 'u1', workspaceId: 'w-other' });
    expect(refused).toMatchObject({ ok: false, scope: 'user' });
    // Another person is unaffected.
    expect((await checkSpendLimit('image', { userId: 'u2', workspaceId: 'w-other' })).ok).toBe(true);
    vi.setSystemTime(new Date('2026-09-29T12:01:01Z'));
    expect((await checkSpendLimit('image', { userId: 'u1', workspaceId: 'w-other' })).ok).toBe(true);
  });

  it('limits per workspace across people', async () => {
    const n = SPEND_LIMITS.image.workspace[0];
    for (let i = 0; i < n; i++) expect((await checkSpendLimit('image', { userId: `u${i}`, workspaceId: 'shared' })).ok).toBe(true);
    expect(await checkSpendLimit('image', { userId: 'fresh', workspaceId: 'shared' })).toMatchObject({ ok: false, scope: 'workspace' });
  });

  it('kinds count separately', async () => {
    for (let i = 0; i < SPEND_LIMITS.image.user[0]; i++) await checkSpendLimit('image', { userId: 'u' });
    expect((await checkSpendLimit('model', { userId: 'u' })).ok).toBe(true);
  });

  it('limitSpend returns a 429 with retry-after', async () => {
    for (let i = 0; i < SPEND_LIMITS.image.user[0]; i++) expect(await limitSpend('image', { userId: 'x' })).toBeNull();
    const res = await limitSpend('image', { userId: 'x' });
    expect(res?.status).toBe(429);
    expect(Number(res?.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await res?.json()).toMatchObject({ error: 'rate_limited', scope: 'user' });
  });
});

describe('localSlidingWindow', () => {
  it('reports when the oldest hit leaves the window', () => {
    expect(localSlidingWindow('k', 1, 60_000, 1000).ok).toBe(true);
    expect(localSlidingWindow('k', 1, 60_000, 2000)).toEqual({ ok: false, reset: 61_000 });
  });

  it('reads window lengths', () => {
    expect(durationMs('1 m')).toBe(60_000);
    expect(durationMs('1 d')).toBe(86_400_000);
  });

  it('spendLimitResponse names the workspace window', async () => {
    const res = spendLimitResponse({ ok: false, scope: 'workspace', reset: Date.now() + 5_000 });
    expect((await res.json()).message).toMatch(/workspace/);
  });

  it('API-key calls have only the workspace window, and a day window says hours', async () => {
    for (let i = 0; i < SPEND_LIMITS.prompt_research.workspace[0]; i++) {
      expect((await checkSpendLimit('prompt_research', { userId: null, workspaceId: 'api' })).ok).toBe(true);
    }
    const refused = await checkSpendLimit('prompt_research', { userId: null, workspaceId: 'api' });
    expect(refused).toMatchObject({ ok: false, scope: 'workspace' });
    expect(spendLimitMessage(refused)).toMatch(/about \d+ hours/);
  });
});

describe('limitWindow', () => {
  it('limits each id under a prefix on its own', async () => {
    expect((await limitWindow('test:token', 't1', [2, '10 m'])).ok).toBe(true);
    expect((await limitWindow('test:token', 't1', [2, '10 m'])).ok).toBe(true);
    expect((await limitWindow('test:token', 't1', [2, '10 m'])).ok).toBe(false);
    expect((await limitWindow('test:token', 't2', [2, '10 m'])).ok).toBe(true);
    expect((await limitWindow('test:ip', 't1', [2, '10 m'])).ok).toBe(true);
  });
});

describe('cooldowns', () => {
  it('"Run all" is refused per workspace after its hourly allowance, whoever presses it', async () => {
    const n = SPEND_LIMITS.prompt_run_all.workspace[0];
    for (let i = 0; i < n; i++) expect(await limitSpend('prompt_run_all', { userId: `u${i}`, workspaceId: 'w' })).toBeNull();
    const res = await limitSpend('prompt_run_all', { userId: 'someone-else', workspaceId: 'w' });
    expect(res?.status).toBe(429);
    expect((await res?.json())?.message).toMatch(/minutes/);
  });

  it('caps unmetered onboarding scrapes per user per day', async () => {
    const n = SPEND_LIMITS.onboarding_scrape.user[0];
    for (let i = 0; i < n; i++) expect((await checkSpendLimit('onboarding_scrape', { userId: 'new' })).ok).toBe(true);
    expect(await checkSpendLimit('onboarding_scrape', { userId: 'new' })).toMatchObject({ ok: false, scope: 'user' });
  });
});
