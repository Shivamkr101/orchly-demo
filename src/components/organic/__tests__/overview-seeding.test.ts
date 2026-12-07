import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { firstTableParams } from '@/lib/organic/overview';
import { DEFAULT_FILTERS } from '../gsc/useGscData';
import { overviewSeededKeys, organicKpisQuery } from '../report/useOrganicData';
import { indexingTotal } from '../gsc/indexingQueries';
import { keepPreviousIf } from '../shared/queries';

const FILTERS = { ...DEFAULT_FILTERS, country: ['usa'], text: [{ field: 'query' as const, op: 'contains' as const, value: 'crm' }] };

describe('overview seeding', () => {
  it('fills exactly the table query each platform opens on (the server and the client agree)', () => {
    for (const platform of ['gsc', 'ga4', 'both', 'bing'] as const) {
      const [, , tableKey] = overviewSeededKeys(platform, 'acme', FILTERS, false);
      const params = tableKey[2] as Record<string, string>;
      for (const [k, v] of Object.entries(firstTableParams(platform))) expect(params[k], `${platform} ${k}`).toBe(v);
      // The filters travel in the same key, so a filter change is a different entry.
      expect(params.country).toBe('usa');
    }
  });

  it('fills the KPI cards under the key the cards read', () => {
    const [kpiKey, seriesKey] = overviewSeededKeys('ga4', 'acme', FILTERS, false);
    expect(kpiKey).toEqual(organicKpisQuery('ga4', 'acme', FILTERS, false).queryKey);
    expect((seriesKey[3] as Record<string, string>).granularity).toBe('day');
    // Seeding and reading go through one cache: what the overview writes, the card finds.
    const qc = new QueryClient();
    qc.setQueryData(kpiKey, { sessions: { value: 1, prev: 1, change: 0 } });
    expect(qc.getQueryData(organicKpisQuery('ga4', 'acme', FILTERS, false).queryKey)).toBeTruthy();
  });
});

describe('keepPreviousIf', () => {
  it('keeps the last answer only while it describes the same thing', () => {
    const same = keepPreviousIf((k) => k[1] === 'gsc');
    expect(same('old', { queryKey: ['organic-kpis', 'gsc'] })).toBe('old');
    expect(same('old', { queryKey: ['organic-kpis', 'ga4'] })).toBeUndefined();
    expect(same(undefined, { queryKey: ['organic-kpis', 'gsc'] })).toBeUndefined();
  });
});

describe('indexing total', () => {
  const summary = [{ coverage_state: 'Submitted and indexed', count: 249 }, { coverage_state: 'Crawled - currently not indexed', count: 17 }];
  it('comes from the coverage summary, all states or the chosen one', () => {
    expect(indexingTotal(summary, null, 0, 25, { rows: new Array(25), hasMore: true })).toBe(266);
    expect(indexingTotal(summary, 'Crawled - currently not indexed', 0, 25, { rows: new Array(17), hasMore: false })).toBe(17);
  });
  it('never claims fewer pages than the ones already shown', () => {
    expect(indexingTotal(summary, 'Crawled - currently not indexed', 0, 25, { rows: new Array(20), hasMore: false })).toBe(20);
    expect(indexingTotal([], null, 2, 25, { rows: new Array(25), hasMore: true })).toBe(76);
  });
  it('a total the read already knows wins', () => {
    expect(indexingTotal(summary, null, 0, 25, { rows: [], hasMore: false, total: 3 })).toBe(3);
  });
});
