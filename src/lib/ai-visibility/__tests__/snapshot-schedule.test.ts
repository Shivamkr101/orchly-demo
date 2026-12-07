import { describe, expect, it } from 'vitest';
import { SNAPSHOT_MAX_WAIT_S, snapshotPollDelays } from '../snapshot-schedule';
import { ENGINE_CIRCUIT } from '../engine-circuit';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('snapshotPollDelays', () => {
  const delays = snapshotPollDelays();

  it('looks early, then backs off, never shrinking', () => {
    expect(delays[0]).toBe(20);
    for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1]);
  });

  it('waits close to the full budget without passing it', () => {
    expect(sum(delays)).toBeLessThanOrEqual(SNAPSHOT_MAX_WAIT_S);
    expect(sum(delays)).toBeGreaterThan(SNAPSHOT_MAX_WAIT_S - 60);
  });

  it('stays far below Inngest\'s per-run step limit (two steps per look)', () => {
    expect(delays.length * 2).toBeLessThan(100);
  });

  it('never outlasts the circuit breaker\'s probe lease, so a slow probe is not joined by a second', () => {
    // + a generous minute for the synchronous trigger request before the first look.
    expect(sum(delays) + 180).toBeLessThan(ENGINE_CIRCUIT.PROBE_LEASE_S);
  });

  it('handles a budget shorter than the ramp', () => {
    expect(snapshotPollDelays(45)).toEqual([20, 20]);
    expect(snapshotPollDelays(10)).toEqual([]);
  });
});
