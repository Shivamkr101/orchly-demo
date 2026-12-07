import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCommitRows, commitSlices, datesInRange, RowCounter } from '../commits';

describe('datesInRange', () => {
  it('lists every day inclusive, across a month end', () => {
    expect(datesInRange('2026-09-29', '2026-10-02')).toEqual(['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02']);
  });
  it('is one day for a single-day range and empty for an inverted one', () => {
    expect(datesInRange('2026-02-28', '2026-02-28')).toEqual(['2026-02-28']);
    expect(datesInRange('2026-03-02', '2026-03-01')).toEqual([]);
  });
  it('rejects junk', () => {
    expect(() => datesInRange('nope', '2026-01-01')).toThrow(/Invalid date range/);
  });
});

describe('buildCommitRows', () => {
  it('commits every day of the range for every datasource, days without rows included', () => {
    const counter = new RowCounter();
    counter.add('gsc_facts', [{ date: '2026-09-01' }, { date: '2026-09-01' }, { date: '2026-09-03' }]);
    counter.add('gsc_totals_daily', [{ date: '2026-09-01' }]);
    const rows = buildCommitRows({
      workspaceId: 'w', sourceKey: 'sc-domain:x.com', version: '2026-09-29 10:00:00',
      startDate: '2026-09-01', endDate: '2026-09-03', datasources: ['gsc_facts', 'gsc_totals_daily'], counter,
    });
    expect(rows).toHaveLength(6);
    const facts = rows.filter((r) => r.datasource === 'gsc_facts').map((r) => [r.date, r.rows]);
    // 2026-09-02 had no rows at all: it is still committed, with 0, so the old version of it stops being read.
    expect(facts).toEqual([['2026-09-01', 2], ['2026-09-02', 0], ['2026-09-03', 1]]);
    expect(rows.every((r) => r.version === '2026-09-29 10:00:00' && r.source_key === 'sc-domain:x.com' && r.workspace_id === 'w')).toBe(true);
  });

  it('counts only the rows the filter keeps (GA4 breakdowns count page rows)', () => {
    const counter = new RowCounter();
    counter.add('ga_breakdowns_daily', [
      { date: '2026-09-01', dimension: 'page' }, { date: '2026-09-01', dimension: 'country' }, { date: '2026-09-01', dimension: 'page' },
    ], (r) => r.dimension === 'page');
    expect(counter.get('ga_breakdowns_daily', '2026-09-01')).toBe(2);
    expect(counter.get('ga_traffic_daily', '2026-09-01')).toBe(0);
  });
});

describe('commitSlices', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('writes the commit rows with wait=true and fails loudly on quarantine', async () => {
    process.env.TINYBIRD_INGEST_TOKEN ??= 'test-token';
    process.env.TINYBIRD_HOST ??= 'https://tb.example.com';
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ successful_rows: 1, quarantined_rows: calls.length > 1 ? 1 : 0 }), { status: 200 });
    }));
    const row = { workspace_id: 'w', datasource: 'gsc_facts' as const, source_key: 's', date: '2026-09-01', version: '2026-09-29 10:00:00', rows: 3 };
    await commitSlices([row]);
    expect(calls[0]).toMatch(/\/v0\/events\?name=slice_commits&wait=true$/);
    await expect(commitSlices([row])).rejects.toThrow(/quarantined/);
    await commitSlices([]);
    expect(calls).toHaveLength(2);
  });
});
