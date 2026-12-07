import { describe, expect, it } from 'vitest';
import { shapeForModel } from '../shape';

const days = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(2025, 9, 20) + i * 86_400_000).toISOString().slice(0, 10);
    return { bucket: d, clicks: 10, impressions: 100 + i, position: i < n / 2 ? 5 : 15 };
  });

const METRICS = ['clicks', 'impressions', { field: 'position', agg: 'avg' as const, weightField: 'impressions' }];

describe('shapeForModel series', () => {
  it('rolls a long daily series up to weeks so the whole window fits, latest data included', () => {
    const rows = days(365);
    const out = shapeForModel({ rows }, { maxRows: 95, series: { key: 'bucket', metrics: METRICS } });
    expect(out.granularity).toBe('week');
    expect(out.rows.length).toBeLessThanOrEqual(95);
    expect(out.truncated).toBeUndefined();
    const total = out.rows.reduce((a, r) => a + Number(r.clicks), 0);
    expect(total).toBe(3650);
    expect(String(out.rows.at(-1)?.bucket) >= '2026-10-12').toBe(true);
  });

  it('weights averaged metrics by their weight field, not by row count', () => {
    const rows = [
      { bucket: '2026-10-19', clicks: 1, impressions: 900, position: 2 },
      { bucket: '2026-10-20', clicks: 1, impressions: 100, position: 12 },
    ];
    const out = shapeForModel({ rows }, { maxRows: 1, series: { key: 'bucket', metrics: METRICS } });
    expect(out.rows[0].position).toBe(3);
  });

  it('keeps the latest points when there is nothing to roll up', () => {
    const rows = days(10).map(({ bucket }) => ({ date: bucket, score: 1 }));
    const out = shapeForModel({ rows }, { maxRows: 3, series: { key: 'date' } });
    expect(out.rows.map((r) => r.date)).toEqual(rows.slice(-3).map((r) => r.date));
    expect(out.truncated?.total).toBe(10);
  });

  it('leaves a series that fits untouched', () => {
    const rows = days(30);
    const out = shapeForModel({ rows }, { maxRows: 95, series: { key: 'bucket', metrics: METRICS } });
    expect(out.rows).toHaveLength(30);
    expect(out.granularity).toBeUndefined();
  });
});
