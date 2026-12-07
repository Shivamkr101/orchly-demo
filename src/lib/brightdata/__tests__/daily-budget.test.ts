import { describe, expect, it, vi } from 'vitest';
import { fakeRedis } from '@/lib/cache/__tests__/fake-redis';
import {
  BrightdataBudgetExceededError,
  DEFAULT_DAILY_RECORD_BUDGET,
  budgetKey,
  dailyRecordBudget,
  isBrightdataBudgetExhausted,
  isBudgetExceededError,
  reserveBrightdataRecords,
} from '../daily-budget';

const now = new Date('2026-09-29T12:00:00Z');

describe('dailyRecordBudget', () => {
  it('reads the env var and falls back on anything that is not a positive number', () => {
    expect(dailyRecordBudget('2500')).toBe(2500);
    expect(dailyRecordBudget(undefined)).toBe(DEFAULT_DAILY_RECORD_BUDGET);
    expect(dailyRecordBudget('')).toBe(DEFAULT_DAILY_RECORD_BUDGET);
    expect(dailyRecordBudget('0')).toBe(DEFAULT_DAILY_RECORD_BUDGET);
    expect(dailyRecordBudget('-5')).toBe(DEFAULT_DAILY_RECORD_BUDGET);
    expect(dailyRecordBudget('lots')).toBe(DEFAULT_DAILY_RECORD_BUDGET);
  });
});

describe('reserveBrightdataRecords', () => {
  it('counts records per UTC day while under the ceiling', async () => {
    const redis = fakeRedis();
    await reserveBrightdataRecords(1, 'test', { redis: redis as never, budget: 10, now });
    await reserveBrightdataRecords(3, 'test', { redis: redis as never, budget: 10, now });
    expect(redis.kv.get(budgetKey(now))).toBe(4);
    expect(budgetKey(now)).toBe('bd:records:2026-09-29');
  });

  it('refuses the purchase that would cross the ceiling, hands it back, and reports once', async () => {
    const redis = fakeRedis();
    const report = vi.fn(async () => {});
    const deps = { redis: redis as never, budget: 5, now, report };
    await reserveBrightdataRecords(5, 'test', deps);

    await expect(reserveBrightdataRecords(1, 'prompt', deps)).rejects.toBeInstanceOf(BrightdataBudgetExceededError);
    await expect(reserveBrightdataRecords(2, 'prompt', deps)).rejects.toThrow(/daily record budget exhausted/);

    // The refused records are not left on the counter, which keeps meaning "bought".
    expect(redis.kv.get(budgetKey(now))).toBe(5);
    // Two refusals, one report: a tripped ceiling refuses thousands and must not page thousands.
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('fails open without Redis', async () => {
    await expect(reserveBrightdataRecords(1_000_000, 'test', { redis: null, budget: 1 })).resolves.toBeUndefined();
  });

  it('fails open when Redis errors', async () => {
    const broken = { incrby: async () => { throw new Error('down'); } };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(reserveBrightdataRecords(1, 'test', { redis: broken as never, budget: 1, now })).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

describe('isBrightdataBudgetExhausted', () => {
  it('is true once the day has reached the ceiling', async () => {
    const redis = fakeRedis();
    expect(await isBrightdataBudgetExhausted({ redis: redis as never, budget: 2, now })).toBe(false);
    redis.kv.set(budgetKey(now), 2);
    expect(await isBrightdataBudgetExhausted({ redis: redis as never, budget: 2, now })).toBe(true);
    expect(await isBrightdataBudgetExhausted({ redis: null, budget: 2, now })).toBe(false);
  });
});

describe('isBudgetExceededError', () => {
  it('recognises the error and its message after it has been wrapped', () => {
    const err = new BrightdataBudgetExceededError(10, 10);
    expect(isBudgetExceededError(err)).toBe(true);
    expect(isBudgetExceededError(new Error(`Prompt execution failed: ${err.message}`))).toBe(true);
    expect(isBudgetExceededError(new Error('Snapshot polling timeout after 600000ms'))).toBe(false);
  });
});
