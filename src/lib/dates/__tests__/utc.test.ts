import { describe, expect, it } from 'vitest';
import { utcDay, utcDaysAgo } from '../utc';

describe('utc days', () => {
  it('reads the UTC day of a moment in any form', () => {
    const at = Date.UTC(2026, 10, 28, 23, 30);
    expect(utcDay(at)).toBe('2026-11-28');
    expect(utcDay(new Date(at))).toBe('2026-11-28');
    expect(utcDay('2026-11-28T23:30:00Z')).toBe('2026-11-28');
  });

  it('counts days back across a month end', () => {
    expect(utcDaysAgo(28, Date.UTC(2026, 10, 28, 12))).toBe('2026-10-31');
    expect(utcDaysAgo(0, Date.UTC(2026, 10, 28, 12))).toBe('2026-11-28');
  });
});
