import { describe, it, expect } from 'vitest';
import { TurnResults, pickRows } from '../turn-results';

describe('TurnResults', () => {
  it('remembers a successful read and hands back the latest', () => {
    const r = new TurnResults();
    r.record('get_gsc_data', { ok: true, data: { rows: [{ a: 1 }] } });
    r.record('get_gsc_data', { ok: true, data: { rows: [{ a: 2 }] } });
    expect((r.latest('get_gsc_data') as any).rows[0].a).toBe(2);
  });

  it('ignores failures and empty payloads: there is nothing to draw', () => {
    const r = new TurnResults();
    r.record('get_gsc_data', { ok: false, error: 'boom' });
    r.record('get_ga4_data', { ok: true });
    expect(r.latest('get_gsc_data')).toBeUndefined();
    expect(r.latest('get_ga4_data')).toBeUndefined();
    expect(r.available()).toEqual([]);
  });

  it('lists what can be charted, for the error message when a reference misses', () => {
    const r = new TurnResults();
    r.record('get_gsc_data', { ok: true, data: { rows: [{ a: 1 }] } });
    r.record('get_ai_visibility', { ok: true, data: { rows: [{ b: 1 }] } });
    expect(r.available()).toEqual(['get_gsc_data', 'get_ai_visibility']);
  });

  it('keeps memory bounded per tool', () => {
    const r = new TurnResults();
    for (let i = 0; i < 10; i++) r.record('t', { ok: true, data: { rows: [{ i }] } });
    expect((r.latest('t') as any).rows[0].i).toBe(9);
  });
});

describe('pickRows', () => {
  it('finds the insight envelope rows', () => {
    const rows = pickRows({ summary: { clicks: 10 }, rows: [{ page: '/a' }, { page: '/b' }] });
    expect(rows).toHaveLength(2);
  });

  it('accepts a bare array', () => {
    expect(pickRows([{ a: 1 }])).toHaveLength(1);
  });

  it('follows a dot-path into a nested branch', () => {
    const payload = { movers: { gained: [{ q: 'x' }], lost: [{ q: 'y' }, { q: 'z' }] } };
    expect(pickRows(payload, 'movers.gained')).toHaveLength(1);
    expect(pickRows(payload, 'movers.lost')).toHaveLength(2);
  });

  it('returns null for a path that does not exist, so the tool can say so', () => {
    expect(pickRows({ rows: [{ a: 1 }] }, 'movers.gained')).toBeNull();
  });

  it('returns null rather than guessing on a non-row shape', () => {
    expect(pickRows({ summary: { clicks: 10 } })).toBeNull();
    expect(pickRows([1, 2, 3])).toBeNull();
    expect(pickRows(null)).toBeNull();
    expect(pickRows([])).toBeNull();
  });

  it('digs one level under data for older tool shapes', () => {
    expect(pickRows({ data: { items: [{ a: 1 }] } })).toHaveLength(1);
  });
});
