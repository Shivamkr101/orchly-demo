import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * What a GSC re-sync sends to Tinybird: data first (each request waiting until written), the commit
 * last, and never a delete. The GSC API is faked; fetch records every Tinybird call.
 */
const rows = (dims: string[], date: string) => {
  if (dims.length === 3) return [{ keys: [date, 'USA', 'DESKTOP'], clicks: 3, impressions: 10, position: 2 }];
  if (dims.length === 2) return [{ keys: [date, 'https://x.com/a'], clicks: 3, impressions: 10, position: 2 }];
  return [
    { keys: [date, 'q1', 'https://x.com/a', 'usa', 'desktop'], clicks: 2, impressions: 5, position: 1 },
    { keys: [date, 'q2', 'https://x.com/a', 'usa', 'desktop'], clicks: 1, impressions: 5, position: 3 },
  ];
};

vi.mock('../client', () => ({
  getGscConnection: vi.fn(),
  // Google returns data for the first day only: the second day must still be committed (empty).
  querySearchAnalytics: vi.fn(async (_a: unknown, _c: unknown, o: { startDate: string; dimensions: string[] }) => rows(o.dimensions, o.startDate)),
  streamSearchAnalytics: vi.fn(async function* (_a: unknown, _c: unknown, o: { startDate: string; dimensions: string[] }) {
    yield rows(o.dimensions, o.startDate);
  }),
}));

describe('syncSiteRange', () => {
  const calls: { url: string; body: string }[] = [];

  beforeEach(() => {
    vi.stubEnv('TINYBIRD_INGEST_TOKEN', 'test-token');
    vi.stubEnv('TINYBIRD_HOST', 'https://tb.example.com');
    calls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ successful_rows: 1, quarantined_rows: 0 }), { status: 200 });
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('appends every table with wait=true, then commits every day of the range, and deletes nothing', async () => {
    const { syncSiteRange } = await import('../ingest');
    const res = await syncSiteRange({} as never, {
      workspaceId: '59ed8f73-e1db-42e6-bd4c-d849995f78fe', siteUrl: 'sc-domain:x.com',
      startDate: '2026-09-20', endDate: '2026-09-21', connection: {} as never,
    });
    expect(res).toEqual({ factRows: 2, totalsRows: 1, pageRows: 1 });

    const names = calls.map((c) => new URL(c.url).searchParams.get('name'));
    expect(names).toEqual(['gsc_totals_daily', 'gsc_page_daily', 'gsc_facts', 'slice_commits']);
    expect(calls.every((c) => c.url.includes('/v0/events?') && c.url.endsWith('wait=true'))).toBe(true);
    expect(calls.some((c) => /delete|\/v0\/sql/.test(c.url))).toBe(false);

    const version = JSON.parse(calls[2].body.split('\n')[0]).ingested_at;
    const commits = calls[3].body.split('\n').map((l) => JSON.parse(l));
    expect(commits.map((c) => `${c.datasource} ${c.date} ${c.rows}`)).toEqual([
      'gsc_totals_daily 2026-09-20 1', 'gsc_totals_daily 2026-09-21 0',
      'gsc_page_daily 2026-09-20 1', 'gsc_page_daily 2026-09-21 0',
      'gsc_facts 2026-09-20 2', 'gsc_facts 2026-09-21 0',
    ]);
    expect(commits.every((c) => c.version === version && c.source_key === 'sc-domain:x.com')).toBe(true);
  });

  it('commits nothing when a write fails part-way, so the previous version stays the one read', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push({ url, body: '' });
      return url.includes('name=gsc_facts') ? new Response('boom', { status: 500 }) : new Response(JSON.stringify({ successful_rows: 1, quarantined_rows: 0 }), { status: 200 });
    }));
    const { syncSiteRange } = await import('../ingest');
    await expect(syncSiteRange({} as never, {
      workspaceId: '59ed8f73-e1db-42e6-bd4c-d849995f78fe', siteUrl: 'sc-domain:x.com',
      startDate: '2026-09-20', endDate: '2026-09-20', connection: {} as never,
    })).rejects.toThrow(/500/);
    expect(calls.some((c) => c.url.includes('name=slice_commits'))).toBe(false);
  });
});
