import { describe, expect, it } from 'vitest';
import { parseDay, pctChange, trafficWindow, windowIsLive } from '../window';

const NOW = Date.parse('2026-09-29T10:00:00Z');

describe('trafficWindow', () => {
  it('takes the previous period as the same number of days right before', () => {
    expect(trafficWindow('2026-09-15', '2026-09-29')).toEqual({
      date_from: '2026-09-15', date_to: '2026-09-29', prev_date_from: '2026-08-31', prev_date_to: '2026-09-14',
    });
  });

  it('handles a one-day window', () => {
    expect(trafficWindow('2026-09-29', '2026-09-29')).toEqual({
      date_from: '2026-09-29', date_to: '2026-09-29', prev_date_from: '2026-09-28', prev_date_to: '2026-09-28',
    });
  });

  it('defaults to the last 14 days ending today, as the routes always did', () => {
    expect(trafficWindow(null, null, NOW)).toMatchObject({ date_from: '2026-09-15', date_to: '2026-09-29' });
  });

  it('accepts full ISO timestamps and swaps a reversed range', () => {
    expect(trafficWindow('2026-09-29T00:00:00.000Z', '2026-09-20')).toMatchObject({ date_from: '2026-09-20', date_to: '2026-09-29' });
  });

  it('crosses month and year boundaries on calendar days', () => {
    expect(trafficWindow('2026-01-01', '2026-01-31')).toMatchObject({ prev_date_from: '2025-12-01', prev_date_to: '2025-12-31' });
  });
});

describe('parseDay', () => {
  it('rejects anything that is not a calendar day', () => {
    expect(parseDay("2026-09-01' OR 1=1")).toBe('2026-09-01');
    expect(parseDay('yesterday')).toBeNull();
    expect(parseDay('')).toBeNull();
  });
});

describe('windowIsLive', () => {
  it('is live when the window reaches yesterday or later (UTC)', () => {
    expect(windowIsLive('2026-09-29', NOW)).toBe(true);
    expect(windowIsLive('2026-09-28', NOW)).toBe(true);
    expect(windowIsLive('2026-09-27', NOW)).toBe(false);
  });
});

describe('pctChange', () => {
  it('reads no previous traffic as +100% when there is some now', () => {
    expect(pctChange(5, 0)).toBe(100);
    expect(pctChange(0, 0)).toBe(0);
    expect(pctChange(150, 100)).toBe(50);
  });
});
