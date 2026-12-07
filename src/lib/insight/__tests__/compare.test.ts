import { describe, expect, it } from 'vitest';
import { diffRows, num, pctChange, summarize, summarizeVs, topMovers, withDeltas } from '../compare';

describe('num', () => {
  it('passes numbers through and parses numeric strings', () => {
    expect(num(12)).toBe(12);
    expect(num('12.5')).toBe(12.5);
    expect(num(0)).toBe(0);
  });

  it('returns null for absent or unparseable values rather than inventing a zero', () => {
    expect(num(null)).toBeNull();
    expect(num(undefined)).toBeNull();
    expect(num('')).toBeNull();
    expect(num('n/a')).toBeNull();
    expect(num(Number.NaN)).toBeNull();
  });
});

describe('pctChange', () => {
  it('computes percent movement against the baseline', () => {
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(50, 100)).toBe(-50);
  });

  it('is null when there is no baseline to divide by', () => {
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(10, null)).toBeNull();
    expect(pctChange(null, 10)).toBeNull();
  });

  it('uses the magnitude of a negative baseline so the sign tracks the movement', () => {
    expect(pctChange(-5, -10)).toBe(50);
  });
});

describe('withDeltas', () => {
  const rows = [
    { brand: 'us', mentions: 120, mentions_prev: 100 },
    { brand: 'rival', mentions: 40, mentions_prev: 80 },
    { brand: 'newcomer', mentions: 9, mentions_prev: 0 },
  ];

  it('adds _change and _pct from the pipe supplied _prev twin', () => {
    const out = withDeltas(rows, { metrics: ['mentions'] });
    expect(out[0].mentions_change).toBe(20);
    expect(out[0].mentions_pct).toBe(20);
    expect(out[1].mentions_change).toBe(-40);
    expect(out[1].mentions_pct).toBe(-50);
  });

  it('reports a raw change but no percentage when the baseline was zero', () => {
    const out = withDeltas(rows, { metrics: ['mentions'] });
    expect(out[2].mentions_change).toBe(9);
    expect(out[2].mentions_pct).toBeNull();
  });

  it('leaves the original columns intact', () => {
    const out = withDeltas(rows, { metrics: ['mentions'] });
    expect(out[0].brand).toBe('us');
    expect(out[0].mentions).toBe(120);
  });

  it('joins a separate previous row set on the key when there is no _prev twin', () => {
    const cur = [{ domain: 'a.com', citations: 30 }, { domain: 'b.com', citations: 5 }];
    const prev = [{ domain: 'a.com', citations: 10 }];
    const out = withDeltas(cur, { key: 'domain', metrics: ['citations'], prevRows: prev });
    expect(out[0].citations_change).toBe(20);
    expect(out[0].citations_prev).toBe(10);
    // Missing from the previous set means it did not exist, which is a zero baseline, not unknown.
    expect(out[1].citations_change).toBe(5);
    expect(out[1].citations_prev).toBe(0);
  });

  it('prefers the row own _prev twin over the joined set, since both came from one scan', () => {
    const cur = [{ domain: 'a.com', citations: 30, citations_prev: 25 }];
    const prev = [{ domain: 'a.com', citations: 10 }];
    const out = withDeltas(cur, { key: 'domain', metrics: ['citations'], prevRows: prev });
    expect(out[0].citations_change).toBe(5);
  });

  it('emits nulls, not zeros, when neither period has a value', () => {
    const out = withDeltas([{ k: 'x', mentions: null, mentions_prev: null }], { metrics: ['mentions'] });
    expect(out[0].mentions_change).toBeNull();
    expect(out[0].mentions_pct).toBeNull();
  });

  it('respects an explicit prevField', () => {
    const out = withDeltas([{ k: 'x', position: 4, p_position: 10 }], {
      metrics: [{ field: 'position', prevField: 'p_position', lowerIsBetter: true }],
    });
    expect(out[0].position_change).toBe(-6);
  });

  it('does not accumulate floating point noise in the change', () => {
    const out = withDeltas([{ k: 'x', score: 0.3, score_prev: 0.1 }], { metrics: ['score'] });
    expect(out[0].score_change).toBe(0.2);
  });
});

describe('topMovers', () => {
  const rows = withDeltas(
    [
      { brand: 'a', mentions: 200, mentions_prev: 100 },  // +100
      { brand: 'b', mentions: 10, mentions_prev: 60 },    // -50
      { brand: 'c', mentions: 30, mentions_prev: 25 },    // +5
      { brand: 'd', mentions: 1, mentions_prev: 400 },    // -399
      { brand: 'e', mentions: 50, mentions_prev: 50 },    // flat
    ],
    { metrics: ['mentions'] },
  );

  it('ranks by absolute movement in each direction', () => {
    const { gained, lost } = topMovers(rows, { key: 'brand', metric: 'mentions' });
    expect(gained.map((r) => r.brand)).toEqual(['a', 'c']);
    expect(lost.map((r) => r.brand)).toEqual(['d', 'b']);
  });

  it('drops rows that did not move at all', () => {
    const { gained, lost } = topMovers(rows, { key: 'brand', metric: 'mentions' });
    expect([...gained, ...lost].map((r) => r.brand)).not.toContain('e');
  });

  it('honours the limit on each side', () => {
    const { gained, lost } = topMovers(rows, { key: 'brand', metric: 'mentions', limit: 1 });
    expect(gained.map((r) => r.brand)).toEqual(['a']);
    expect(lost.map((r) => r.brand)).toEqual(['d']);
  });

  it('treats a fall as a gain for rank style metrics', () => {
    const ranks = withDeltas(
      [
        { keyword: 'up', position: 3, position_prev: 11 },   // improved by 8
        { keyword: 'down', position: 40, position_prev: 12 }, // worsened by 28
      ],
      { metrics: [{ field: 'position', lowerIsBetter: true }] },
    );
    const { gained, lost } = topMovers(ranks, { key: 'keyword', metric: 'position', lowerIsBetter: true });
    expect(gained.map((r) => r.keyword)).toEqual(['up']);
    expect(lost.map((r) => r.keyword)).toEqual(['down']);
  });

  it('can rank on a delta column the source already computed', () => {
    const pre = [{ keyword: 'k1', change: 4 }, { keyword: 'k2', change: -9 }];
    const { gained, lost } = topMovers(pre, { key: 'keyword', metric: 'position', changeField: 'change' });
    expect(gained.map((r) => r.keyword)).toEqual(['k1']);
    expect(lost.map((r) => r.keyword)).toEqual(['k2']);
  });

  it('returns empty sides for an empty row set', () => {
    expect(topMovers([], { key: 'brand', metric: 'mentions' })).toEqual({ gained: [], lost: [] });
  });
});

describe('summarize', () => {
  const rows = [
    { page: '/a', clicks: 100, clicks_prev: 80, impressions: 1000, position: 4 },
    { page: '/b', clicks: 50, clicks_prev: 70, impressions: 9000, position: 20 },
  ];

  it('totals the current and previous periods and the movement between them', () => {
    const s = summarize(rows, { metrics: ['clicks'] });
    expect(s.clicks).toBe(150);
    expect(s.clicks_prev).toBe(150);
    expect(s.clicks_change).toBe(0);
    expect(s.clicks_pct).toBe(0);
    expect(s.rows).toBe(2);
  });

  it('averages rather than sums the metrics that are rates or ranks', () => {
    const s = summarize(rows, { metrics: [{ field: 'position', agg: 'avg', lowerIsBetter: true }] });
    expect(s.position).toBe(12);
  });

  it('weights an average when a weight column is named', () => {
    const s = summarize(rows, {
      metrics: [{ field: 'position', agg: 'avg', weightField: 'impressions', lowerIsBetter: true }],
    });
    // (4*1000 + 20*9000) / 10000
    expect(s.position).toBe(18.4);
  });

  it('reports null, not zero, for a column that is absent everywhere', () => {
    const s = summarize(rows, { metrics: ['revenue'] });
    expect(s.revenue).toBeNull();
    expect(s.revenue_change).toBeNull();
  });

  it('handles an empty row set without dividing by zero', () => {
    const s = summarize([], { metrics: ['clicks'] });
    expect(s.rows).toBe(0);
    expect(s.clicks).toBeNull();
    expect(s.clicks_pct).toBeNull();
  });

  it('skips null cells instead of counting them as zero in an average', () => {
    const s = summarize([{ p: 1, v: 10 }, { p: 2, v: null }], { metrics: [{ field: 'v', agg: 'avg' }] });
    expect(s.v).toBe(10);
  });
});

describe('diffRows', () => {
  const current = [
    { domain: 'reddit.com', citations: 40 },
    { domain: 'g2.com', citations: 12 },
    { domain: 'brandnew.io', citations: 7 },
  ];
  const previous = [
    { domain: 'reddit.com', citations: 25 },
    { domain: 'g2.com', citations: 30 },
    { domain: 'gone.com', citations: 18 },
  ];

  it('flags rows present now but absent before', () => {
    const d = diffRows(current, previous, { key: 'domain', metrics: ['citations'] });
    expect(d.appeared.map((r) => r.domain)).toEqual(['brandnew.io']);
  });

  it('flags rows present before but absent now, which no join on current rows could find', () => {
    const d = diffRows(current, previous, { key: 'domain', metrics: ['citations'] });
    expect(d.disappeared.map((r) => r.domain)).toEqual(['gone.com']);
    expect(d.disappeared[0].citations).toBe(0);
    expect(d.disappeared[0].citations_change).toBe(-18);
  });

  it('returns the union with deltas on every row', () => {
    const d = diffRows(current, previous, { key: 'domain', metrics: ['citations'] });
    expect(d.rows).toHaveLength(4);
    const reddit = d.rows.find((r) => r.domain === 'reddit.com');
    expect(reddit?.citations_change).toBe(15);
    const g2 = d.rows.find((r) => r.domain === 'g2.com');
    expect(g2?.citations_change).toBe(-18);
  });

  it('caps each side at the limit, biggest first', () => {
    const d = diffRows(
      [{ domain: 'x', c: 1 }, { domain: 'y', c: 9 }],
      [{ domain: 'p', c: 5 }, { domain: 'q', c: 50 }],
      { key: 'domain', metrics: ['c'], limit: 1 },
    );
    expect(d.appeared.map((r) => r.domain)).toEqual(['y']);
    expect(d.disappeared.map((r) => r.domain)).toEqual(['q']);
  });

  it('is empty on both sides when nothing entered or left', () => {
    const same = [{ domain: 'a', c: 1 }];
    const d = diffRows(same, [{ domain: 'a', c: 2 }], { key: 'domain', metrics: ['c'] });
    expect(d.appeared).toEqual([]);
    expect(d.disappeared).toEqual([]);
  });
});

describe('summarizeVs', () => {
  const current = [{ day: '2026-08-01', citations: 10 }, { day: '2026-08-02', citations: 14 }];
  const previous = [{ day: '2026-07-30', citations: 30 }, { day: '2026-07-31', citations: 10 }];

  it('totals two separately fetched windows and the movement between them', () => {
    const s = summarizeVs(current, previous, { metrics: ['citations'] });
    expect(s.citations).toBe(24);
    expect(s.citations_prev).toBe(40);
    expect(s.citations_change).toBe(-16);
    expect(s.citations_pct).toBe(-40);
    expect(s.rows).toBe(2);
    expect(s.prev_rows).toBe(2);
  });

  it('reports the current total with a null movement when the previous window is empty', () => {
    const s = summarizeVs(current, [], { metrics: ['citations'] });
    expect(s.citations).toBe(24);
    expect(s.citations_prev).toBeNull();
    expect(s.citations_change).toBeNull();
    expect(s.citations_pct).toBeNull();
  });

  it('averages rather than sums when the metric says so', () => {
    const s = summarizeVs(
      [{ d: 1, score: 60 }, { d: 2, score: 80 }],
      [{ d: 1, score: 40 }],
      { metrics: [{ field: 'score', agg: 'avg' }] },
    );
    expect(s.score).toBe(70);
    expect(s.score_change).toBe(30);
  });
});
