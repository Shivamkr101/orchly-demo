import { describe, expect, it } from 'vitest';
import { fakeRedis } from '@/lib/cache/__tests__/fake-redis';
import { ENGINE_CIRCUIT, checkEngineCircuit, countsAgainstEngine, recordEngineOutcome } from '../engine-circuit';

const T = ENGINE_CIRCUIT.FAILURE_THRESHOLD;

async function fail(redis: ReturnType<typeof fakeRedis>, engine: string, n: number) {
  for (let i = 0; i < n; i++) await recordEngineOutcome(engine, false, redis as never);
}

describe('engine circuit', () => {
  it('stays closed below the threshold', async () => {
    const redis = fakeRedis();
    await fail(redis, 'perplexity', T - 1);
    expect(await checkEngineCircuit('perplexity', redis as never)).toEqual({ allowed: true, probe: false });
  });

  it('opens at the threshold and skips while open', async () => {
    const redis = fakeRedis();
    await fail(redis, 'perplexity', T);
    expect(await checkEngineCircuit('perplexity', redis as never)).toEqual({ allowed: false, reason: 'open', failures: T });
  });

  it('is per engine', async () => {
    const redis = fakeRedis();
    await fail(redis, 'perplexity', T);
    expect(await checkEngineCircuit('chatgpt', redis as never)).toEqual({ allowed: true, probe: false });
  });

  it('after the cooldown lets exactly one probe through', async () => {
    const redis = fakeRedis();
    await fail(redis, 'perplexity', T);
    redis.kv.delete('circuit:v1:perplexity:open'); // the cooldown TTL elapsing

    expect(await checkEngineCircuit('perplexity', redis as never)).toEqual({ allowed: true, probe: true });
    expect(await checkEngineCircuit('perplexity', redis as never)).toMatchObject({ allowed: false, reason: 'probe-in-flight' });
  });

  it('a failed probe re-opens it; a successful one closes it', async () => {
    const redis = fakeRedis();
    await fail(redis, 'perplexity', T);
    redis.kv.delete('circuit:v1:perplexity:open');
    await checkEngineCircuit('perplexity', redis as never);

    await recordEngineOutcome('perplexity', false, redis as never);
    expect(await checkEngineCircuit('perplexity', redis as never)).toMatchObject({ allowed: false, reason: 'open' });

    redis.kv.delete('circuit:v1:perplexity:open');
    await checkEngineCircuit('perplexity', redis as never);
    await recordEngineOutcome('perplexity', true, redis as never);
    expect(await checkEngineCircuit('perplexity', redis as never)).toEqual({ allowed: true, probe: false });
  });

  it('a success anywhere in the run resets the count', async () => {
    const redis = fakeRedis();
    await fail(redis, 'gemini', T - 1);
    await recordEngineOutcome('gemini', true, redis as never);
    await fail(redis, 'gemini', T - 1);
    expect(await checkEngineCircuit('gemini', redis as never)).toEqual({ allowed: true, probe: false });
  });

  it('fails open without Redis or when Redis errors', async () => {
    expect(await checkEngineCircuit('perplexity', null)).toEqual({ allowed: true, probe: false });
    const broken = { get: async () => { throw new Error('down'); } };
    expect(await checkEngineCircuit('perplexity', broken as never)).toEqual({ allowed: true, probe: false });
    await expect(recordEngineOutcome('perplexity', false, broken as never)).resolves.toBeUndefined();
  });
});

describe('countsAgainstEngine', () => {
  it('counts engine failures', () => {
    expect(countsAgainstEngine(new Error('Brightdata execution failed: Snapshot polling failed: Snapshot polling timeout after 600000ms'))).toBe(true);
    expect(countsAgainstEngine(new Error('Brightdata execution failed: Crawler error: Unexpected Status 502 (no_peer)'))).toBe(true);
  });

  it('does not count answers, our own ceiling, or its own skips', () => {
    expect(countsAgainstEngine(new Error('Prompt execution failed: Brightdata execution failed: No AI Overview available in Google SERP for this query'))).toBe(false);
    expect(countsAgainstEngine(new Error('Bright Data daily record budget exhausted (10/10 records today); scrape skipped'))).toBe(false);
    expect(countsAgainstEngine(new Error('Skipped: perplexity circuit open after 8 consecutive failures (open)'))).toBe(false);
  });
});
