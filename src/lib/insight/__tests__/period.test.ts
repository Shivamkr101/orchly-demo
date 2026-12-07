import { describe, expect, it } from 'vitest';
import { pipeDateParams, resolvePeriod } from '../period';

describe('resolvePeriod', () => {
  it('puts the comparison window immediately before the current one, same length', () => {
    const p = resolvePeriod({ date_from: '2026-08-01', date_to: '2026-08-30' });
    expect(p).toEqual({
      from: '2026-08-01',
      to: '2026-08-30',
      prevFrom: '2026-07-02',
      prevTo: '2026-07-31',
      days: 30,
    });
  });

  it('counts a single day as one day, not zero', () => {
    const p = resolvePeriod({ date_from: '2026-08-15', date_to: '2026-08-15' });
    expect(p.days).toBe(1);
    expect(p.prevFrom).toBe('2026-08-14');
    expect(p.prevTo).toBe('2026-08-14');
  });

  it('crosses a month and a year boundary without drifting', () => {
    const p = resolvePeriod({ date_from: '2026-01-01', date_to: '2026-01-07' });
    expect(p.days).toBe(7);
    expect(p.prevFrom).toBe('2025-12-25');
    expect(p.prevTo).toBe('2025-12-31');
  });

  it('handles a leap day inside the window', () => {
    const p = resolvePeriod({ date_from: '2024-03-01', date_to: '2024-03-31' });
    expect(p.days).toBe(31);
    expect(p.prevTo).toBe('2024-02-29');
    expect(p.prevFrom).toBe('2024-01-30');
  });

  it('swaps a reversed range rather than producing a negative length', () => {
    const p = resolvePeriod({ date_from: '2026-08-30', date_to: '2026-08-01' });
    expect(p.from).toBe('2026-08-01');
    expect(p.to).toBe('2026-08-30');
    expect(p.days).toBe(30);
  });

  it('falls back to the default window when dates are missing or malformed', () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const input of [{}, { date_from: 'last tuesday' }, { date_from: '2026-13-45' }]) {
      const p = resolvePeriod(input);
      expect(p.to).toBe(today);
      expect(p.days).toBe(30);
    }
  });

  it('honours a non-default window length', () => {
    const p = resolvePeriod({ date_to: '2026-08-30' }, 7);
    expect(p.from).toBe('2026-08-24');
    expect(p.days).toBe(7);
  });

  it('never leaves a gap or an overlap between the two windows', () => {
    const p = resolvePeriod({ date_from: '2026-05-10', date_to: '2026-06-04' });
    const dayBeforeFrom = new Date(`${p.from}T00:00:00Z`);
    dayBeforeFrom.setUTCDate(dayBeforeFrom.getUTCDate() - 1);
    expect(p.prevTo).toBe(dayBeforeFrom.toISOString().slice(0, 10));
  });

  it('emits the four pipe params under the names the pipes declare', () => {
    const p = resolvePeriod({ date_from: '2026-08-01', date_to: '2026-08-07' });
    expect(pipeDateParams(p)).toEqual({
      date_from: '2026-08-01',
      date_to: '2026-08-07',
      prev_date_from: '2026-07-25',
      prev_date_to: '2026-07-31',
    });
  });
});
