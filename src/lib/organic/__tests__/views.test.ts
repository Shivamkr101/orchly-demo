import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/cache/redis-cache', () => ({
  // No Redis: every cache computes, as in local dev.
  withViewCache: (o: { compute: () => Promise<unknown> }) => o.compute(),
  withCache: (_k: string, _t: unknown, fn: () => Promise<unknown>) => fn(),
  invalidate: async () => {},
  getDataVersion: async () => '0',
}));
vi.mock('@/lib/gsc/segments', async (orig) => ({
  ...(await orig<typeof import('@/lib/gsc/segments')>()),
  loadSegmentDefs: async () => ({
    branded: [],
    clusters: [{ id: 'c1', name: 'Price', keywords: ['price'] }],
    groups: [
      { id: 'g1', name: 'Blog', match: 'all', rules: [{ op: 'contains', value: '/blog' }] },
      { id: 'g2', name: 'Docs', match: 'any', rules: [{ op: 'contains', value: '/docs' }] },
      { id: 'g3', name: 'Empty', match: 'all', rules: [] },
    ],
  }),
}));

import { bingDimension, bingKpis, bingTextFilters, pctChange, type PipeReader } from '../views';
import { combinedGroupTable, gscGroupTable } from '../groups';
import { firstTableParams } from '../overview';

const sp = (q: string) => new URLSearchParams(q);
/** A reader that records its calls and answers from a table of canned rows per pipe. */
function fakeReader(rows: Record<string, unknown[]>) {
  const calls: { pipe: string; params: Record<string, unknown> }[] = [];
  const read: PipeReader = async <T,>(pipe: string, params: Record<string, unknown>) => {
    calls.push({ pipe, params });
    return (rows[pipe] ?? []) as T[];
  };
  return { read, calls };
}

describe('pctChange', () => {
  it('is a percent with one decimal, null without a base', () => {
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(1, 3)).toBe(-66.7);
    expect(pctChange(5, 0)).toBeNull();
  });
});

describe('Bing', () => {
  it('KPI change is a percent like every other platform, position inverted', async () => {
    const { read } = fakeReader({
      bing_kpis_totals: [
        { period: 'current', clicks: 120, impressions: 1000, ctr: 0.12, position: 8 },
        { period: 'previous', clicks: 100, impressions: 1000, ctr: 0.1, position: 10 },
      ],
    });
    const { kpis } = await bingKpis({ workspaceId: 'w', siteUrl: 's' }, sp('range=28d'), read);
    expect(kpis.clicks).toEqual({ value: 120, prev: 100, change: 20 });
    expect(kpis.position.change).toBe(25); // 10 -> 8 is better
  });

  it('a table takes its own field text filters and reports the others as not applied', () => {
    const q = sp('query_contains=crm&query_not_eq=acme&page_contains=/blog');
    expect(bingTextFilters(q, 'query')).toEqual({ params: { text_contains: 'crm', text_not_eq: 'acme' }, ignored: ['page'] });
    expect(bingTextFilters(q, 'page')).toEqual({ params: { text_contains: '/blog' }, ignored: ['query'] });
    expect(bingTextFilters(sp(''), 'page')).toEqual({ params: {}, ignored: [] });
  });

  it('the dimension read passes the filters and keys rows by the dimension', async () => {
    const { read, calls } = fakeReader({ bing_dimension: [{ dim: '/pricing', clicks: 3, impressions: 9, ctr: 0.33, position: 2 }] });
    const out = await bingDimension({ workspaceId: 'w', siteUrl: 's' }, sp('dim=page&page_not_contains=tag&query_eq=x'), read);
    expect(calls[0].pipe).toBe('bing_dimension');
    expect(calls[0].params).toMatchObject({ dim: 'page', text_not_contains: 'tag', limit: 200 });
    // The period before is read too, for the % change the pipe does not give.
    expect(calls).toHaveLength(2);
    expect(calls[1].params.date_to).not.toBe(calls[0].params.date_to);
    expect(out).toEqual({
      dim: 'page',
      rows: [{ page: '/pricing', clicks: 3, impressions: 9, ctr: 0.33, position: 2, clicks_change: 0, impressions_change: 0, ctr_change: 0, position_change: 0 }],
      ignored: ['query'],
    });
  });
});

describe('group tables', () => {
  it('Search Console groups are one pipe call, rows in definition order until sorted by clicks', async () => {
    const { read, calls } = fakeReader({
      gsc_group_kpis: [
        { g: 2, n_cur: 3, n_prev: 2, clicks: 50, impressions: 500, ctr: 0.1, position: 4, clicks_prev: 25, impressions_prev: 500, ctr_prev: 0.05, position_prev: 5 },
      ],
    });
    const out = await gscGroupTable({ workspaceId: 'w', siteUrl: 's', admin: {} as never }, sp('range=28d&country=usa&branded=branded'), 'group', read);
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toMatchObject({ field: 'page', country: ['usa'], group_matches: '["all","any"]' });
    expect(calls[0].params).not.toHaveProperty('query_contains_any'); // the grouping replaces segments
    expect(out.rows.map((r) => r.id)).toEqual(['g2', 'g1']);
    expect(out.rows[0]).toMatchObject({ clicks: 50, clicks_change: 100, ctr_change: 100, position_change: 25 });
    expect(out.rows[1]).toMatchObject({ clicks: 0, impressions: 0, clicks_change: null });
  });

  it('clusters read the query column', async () => {
    const { read, calls } = fakeReader({});
    const out = await gscGroupTable({ workspaceId: 'w', siteUrl: 's', admin: {} as never }, sp('range=28d'), 'cluster', read);
    expect(calls[0].params).toMatchObject({ field: 'query', group_rules: '[[1,"c","price"]]' });
    expect(out.rows).toEqual([expect.objectContaining({ id: 'c1', clicks: 0 })]);
  });

  it('combined: two calls whatever the group count; no current rows reads as null, a change needs both periods', async () => {
    const { read, calls } = fakeReader({
      gsc_group_kpis: [{ g: 1, n_cur: 1, n_prev: 0, clicks: 10, impressions: 100, ctr: 0.1, position: 3, clicks_prev: 0, impressions_prev: 0, ctr_prev: 0, position_prev: 0 }],
      ga_group_kpis: [{ g: 2, n_cur: 4, n_prev: 4, sessions: 30, users: 20, views: 60, conversions: 2, revenue: 10, sessions_prev: 15, users_prev: 10, views_prev: 30, conversions_prev: 1, revenue_prev: 5 }],
    });
    const out = await combinedGroupTable({ workspaceId: 'w', siteUrl: 's', propertyId: 'p', admin: {} as never }, sp('range=28d&channel=Email&page_contains=x'), read);
    expect(calls.map((c) => c.pipe).sort()).toEqual(['ga_group_kpis', 'gsc_group_kpis']);
    expect(calls.find((c) => c.pipe === 'gsc_group_kpis')!.params).not.toHaveProperty('channel');
    expect(calls.find((c) => c.pipe === 'ga_group_kpis')!.params).toMatchObject({ channel: ['Email'] });
    const blog = out.rows.find((r) => r.id === 'g1')!;
    const docs = out.rows.find((r) => r.id === 'g2')!;
    expect(blog).toMatchObject({ clicks: 10, clicks_change: null, sessions: null, sessions_change: null });
    expect(docs).toMatchObject({ clicks: null, sessions: 30, sessions_change: 100, revenue_change: 100 });
  });
});

describe('overview first table', () => {
  it('asks each platform for the table its first tab opens on', () => {
    expect(firstTableParams('gsc')).toMatchObject({ dimension: 'query', sort_metric: 'clicks', offset: '0', limit: '25' });
    expect(firstTableParams('ga4')).toMatchObject({ dimension: 'page', sort_metric: 'sessions' });
    expect(firstTableParams('both')).toMatchObject({ dimension: 'page', sort_metric: 'clicks' });
    expect(firstTableParams('bing')).toEqual({ dim: 'query' });
  });
});
