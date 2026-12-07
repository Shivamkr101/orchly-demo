import { describe, expect, it } from 'vitest';
import { toDay, dayRange, rangeKey } from '../dates/calendar';
import { isPersisted } from '../query-persist';
import { serverTiming, recordTiming } from '../perf/server-timing';

describe('calendar days', () => {
  it('uses the local calendar day, not the UTC one', () => {
    const lateEvening = new Date(2026, 8, 29, 23, 30); // local time
    expect(toDay(lateEvening)).toBe('2026-09-29');
    expect(dayRange(new Date(2026, 8, 1), lateEvening)).toEqual({ start_date: '2026-09-01', end_date: '2026-09-29' });
    expect(rangeKey(new Date(2026, 8, 1, 0, 0), new Date(2026, 8, 29, 0, 1))).toBe('2026-09-01..2026-09-29');
  });
});

describe('query persistence', () => {
  it('keeps listed families and prefixed ones, and nothing else', () => {
    expect(isPersisted(['gsc-kpis', 'ws'])).toBe(true);
    expect(isPersisted(['ai-traffic-overview', 'ws'])).toBe(true);
    expect(isPersisted(['subscription', 'org'])).toBe(true);
    expect(isPersisted(['site-health-issues'])).toBe(true);
    expect(isPersisted(['documents', 'ws'])).toBe(false);
    expect(isPersisted([{ scope: 'x' }])).toBe(false);
  });
});

describe('server timing', () => {
  it('sums ambient Tinybird time and times explicit steps', async () => {
    const t = serverTiming();
    await t.time('ctx', Promise.resolve(1));
    recordTiming('tb', 12);
    recordTiming('tb', 8);
    const header = t.header();
    expect(header).toMatch(/ctx;dur=\d/);
    expect(header).toContain('tb;dur=20.0;desc="2x"');
    expect(header).toMatch(/total;dur=\d/);
  });
});
