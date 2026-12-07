import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/blob-store', () => ({
  getBlobStore: () => ({
    getResponses: async (_ws: string, ids: string[]) =>
      new Map(ids.map((id) => [id, { response_text: `${id}:` + 'x'.repeat(2000) }])),
  }),
}));

import { previousWindow, dayBounds, trackedBrandsOf, scannedUrls } from '../route-kit';
import { responsePreview, previewsFor, RESPONSE_PREVIEW_CHARS } from '../response-preview';
import { assembleFanoutSummary } from '../fanout-summary';
import { splitPromptMetrics, enrichPrompt } from '../prompt-metrics';
import { splitOverview } from '../tinybird-analytics';
import { assembleRecentMentions, type FeedRow } from '../recent-mentions';

/** A Supabase stub with only the calls scannedUrls makes. */
type ScanDb = Parameters<typeof scannedUrls>[0];

describe('route-kit', () => {
  it('previous window has the same length and ends the day before', () => {
    expect(previousWindow('2026-09-01', '2026-09-30')).toEqual({ from: '2026-08-02', to: '2026-08-31' });
    expect(previousWindow('2026-09-28', '2026-09-28')).toEqual({ from: '2026-09-27', to: '2026-09-27' });
  });

  it('day bounds span the rows, ignoring junk', () => {
    expect(dayBounds(['2026-09-03 10:00:00', null, '2026-08-30 23:59:59', 'x'])).toEqual({ exec_from: '2026-08-30', exec_to: '2026-09-03' });
    expect(dayBounds([])).toEqual({});
  });

  it('tracked brands keep the historical order (competitors by name, own last)', () => {
    const ctx = { trackedBrands: [
      { brand_id: 'o', name: 'Own', domain: 'own.com', kind: 'own' },
      { brand_id: 'a', name: 'Alpha', domain: null, kind: 'competitor' },
      { brand_id: 'b', name: 'Beta', domain: 'b.com', kind: 'competitor' },
    ] };
    expect(trackedBrandsOf(ctx).map((b) => b.id)).toEqual(['a', 'b', 'o']);
    expect(trackedBrandsOf(ctx)[2]).toEqual({ id: 'o', canonical_name: 'Own', primary_domain: 'own.com', kind: 'own' });
  });

  it('scannedUrls uses one RPC and falls back to parallel batches', async () => {
    const rpc = vi.fn(async () => ({ data: ['a', 'b'], error: null }));
    expect([...(await scannedUrls({ rpc } as unknown as ScanDb, ['a', 'b', 'c', 'a']))]).toEqual(['a', 'b']);
    expect(rpc).toHaveBeenCalledWith('citation_pages_scanned', { p_urls: ['a', 'b', 'c'] });

    const calls: string[][] = [];
    const db = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
      from: () => ({ select: () => ({ eq: () => ({ in: async (_c: string, urls: string[]) => { calls.push(urls); return { data: urls.slice(0, 1).map((u) => ({ normalized_url: u })) }; } }) }) }),
    };
    const urls = Array.from({ length: 320 }, (_, i) => `u${i}`);
    const out = await scannedUrls(db as unknown as ScanDb, urls);
    expect(calls.map((c) => c.length)).toEqual([150, 150, 20]);
    expect(out.size).toBe(3);
  });
});

describe('response previews', () => {
  it('stores the first RESPONSE_PREVIEW_CHARS, or null for no body', () => {
    expect(responsePreview('  ')).toBeNull();
    expect(responsePreview(null)).toBeNull();
    expect(responsePreview('y'.repeat(5000))!.length).toBe(RESPONSE_PREVIEW_CHARS);
  });

  it('reads Storage only for rows without a stored preview', async () => {
    const out = await previewsFor('ws', ['a', 'b'], new Map([['a', 'short answer'], ['b', null]]));
    expect(out.get('a')).toEqual({ text: 'short answer', truncated: false });
    expect(out.get('b')!.text.startsWith('b:')).toBe(true);
    expect(out.get('b')!.text.length).toBe(RESPONSE_PREVIEW_CHARS);
    expect(out.get('b')!.truncated).toBe(true);
  });
});

describe('fanout summary', () => {
  it('measures the search rate over reporting platforms only, with changes from _prev', () => {
    const s = assembleFanoutSummary([
      { section: 'series', k: '2026-09-02', unique_queries: 2, occurrences: 3, executions: 1, total_executions: 4 },
      { section: 'series', k: '2026-09-01', unique_queries: 5, occurrences: 6, executions: 3, total_executions: 6 },
      { section: 'summary', unique_queries: 7, occurrences: 9, executions: 4, platforms: ['chatgpt'], unique_queries_prev: 5, occurrences_prev: 9, executions_prev: 2, total_executions: 10, total_executions_prev: 10 },
    ]);
    expect(s.search_rate).toBe(40);
    expect(s.changes).toEqual({ unique_queries: 40, occurrences: 0, search_rate: 100 });
    expect(s.series.map((p) => [p.date, p.search_rate])).toEqual([['2026-09-01', 50], ['2026-09-02', 25]]);
  });

  it('is null, not zero, when no platform reports fan-outs', () => {
    const s = assembleFanoutSummary([{ section: 'summary', platforms: [], executions: 0 }]);
    expect(s.search_rate).toBeNull();
    expect(s.total_executions).toBe(0);
  });
});

describe('prompt metrics', () => {
  it('regroups sections by prompt and enriches a prompt row', () => {
    const m = splitPromptMetrics([
      { section: 'exec', k: 'p1', total_executions: 10, total_executions_prev: 5, reporting_executions: 4, reporting_executions_prev: 2 },
      { section: 'brand', k: 'p1', own_appearances: 3, own_appearances_prev: 1, own_mentions: 3, own_mentions_prev: 1, avg_rank: 2, avg_rank_prev: 3, all_mentions: 12, all_mentions_prev: 4, brand_names: ['Own', 'X'], brand_domains: ['own.com', ''], brand_appearances: [3, 2], brand_is_primary: [1, 0] },
      { section: 'sent', k: 'p1', avg_score: 75, avg_score_prev: 50 },
      { section: 'fanout', k: 'p1', times_shown: 2, times_shown_prev: 1 },
      { section: 'topic', k: 't1', avg_score: 66.6 },
    ]);
    expect(m.topicSentiment).toEqual({ t1: 67 });
    const p = enrichPrompt({ id: 'p1', topic_id: 't1', enabled: true }, m);
    expect(p.visibility_score).toBe(30);
    expect(p.share_of_voice).toBe(25);
    expect(p.web_search_rate).toBe(50);
    expect(p.topic_sentiment).toBe(67);
    expect(p.changes).toEqual({ visibility: 10, sentiment: 25, avg_rank: -1, share_of_voice: 0, web_search_rate: 0 });
    expect(p.top_brands[0]).toMatchObject({ name: 'Own', is_primary: true, mention_rate: 30 });
    expect(enrichPrompt({ id: 'none' }, m)).toMatchObject({ execution_count: 0, web_search_rate: null, avg_sentiment: null });
  });
});

describe('visibility overview split', () => {
  it('maps sections back onto the replaced pipes', () => {
    const s = splitOverview([
      { section: 'exec_day', k: '2026-09-02', name: '', completed: 4 },
      { section: 'exec_day', k: '2026-09-01', name: '', completed: 6 },
      { section: 'exec_total', k: '', name: '', completed: 10 },
      { section: 'kpi', k: '', name: '', ewb: 3, recip_rank: 1 },
      { section: 'brand', k: 'b', name: 'B', mentions: 5, ewb: 2, sov: 50, is_own: 0 },
      { section: 'brand', k: 'a', name: 'A', mentions: 5, ewb: 3, sov: 50, is_own: 1 },
      { section: 'source', k: 'y.com', name: '', citations: 2, cited_executions: 2, avg_position: 1, primary_citations: 0 },
      { section: 'source', k: 'x.com', name: '', citations: 2, cited_executions: 1, avg_position: null, primary_citations: 1 },
    ]);
    expect(s.execTs.map((r) => r.bucket)).toEqual(['2026-09-01', '2026-09-02']);
    expect(s.visibility).toEqual({ mentioned: 3, total: 10, visibility: 0.3 });
    expect(s.leaderboard.map((r) => r.brand_id)).toEqual(['a', 'b']);
    expect(s.leaderboard[0].is_own_brand).toBe(true);
    expect(s.topSources.map((r) => r.source_domain)).toEqual(['x.com', 'y.com']);
  });
});

describe('recent mentions', () => {
  it('prefers the Postgres row, falls back to the feed, and flags truncated previews', () => {
    const feed = (r: Partial<FeedRow>) => r as FeedRow;
    const mentions = [feed({ kind: 'mention', execution_id: 'e1', prompt_id: 'p1', platform: 'chatgpt', event_time: '2026-09-01 10:00:00', rank: 2, sentiment_score: 100 })];
    const rows = [
      ...mentions,
      feed({ kind: 'brand', execution_id: 'e1', name: 'Own', domain: 'own.com', rank: 2 }),
      feed({ kind: 'citation', execution_id: 'e1', url: 'https://a.com/x', domain: 'a.com', position: 1, source_type: '' }),
    ];
    const [m] = assembleRecentMentions(mentions, rows, new Map(), new Map([['p1', 'Best CRM?']]), new Map([['e1', { text: 'answer', truncated: true }]]), 'Own');
    expect(m).toMatchObject({ prompt_text: 'Best CRM?', model: 'chatgpt', executed_at: '2026-09-01 10:00:00', response_text: 'answer', response_truncated: true, brand_rank: 2 });
    expect(m.all_brands).toEqual([{ name: 'Own', domain: 'own.com', rank: 2 }]);
    expect(m.citations).toEqual([{ url: 'https://a.com/x', domain: 'a.com', position: 1, source_type: '' }]);
  });
});
