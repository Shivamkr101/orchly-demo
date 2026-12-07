/**
 * One page's detail for the drawer and inspect: Tinybird reads, small Postgres reads and every
 * enricher run in one wave. The prompt wording is read whole rather than after Tinybird names the
 * ids, so a drawer opens in about its slowest single read. The series is also served alone
 * (readPageSeries) so a grain change does not refetch the rest.
 */
import { cachedQueryPipe, queryPipe, type PipeName, type PipeParams } from '@/lib/tinybird/query';
import type { Period } from '@/lib/gsc/dashboard';
import { readPages, type WorkspaceContext } from './server';
import { runPageDetailEnrichers } from './extensions';
import type { PageBot, PageCitation, PageDetail, PageQuery, SeriesPoint } from './detail';
import type { Db } from '@/lib/supabase/db';

const TTL = 600;
type Read = (pipe: PipeName, params: PipeParams) => Promise<Record<string, unknown>[]>;
const readerOf = (uncached?: boolean): Read => (uncached ? (pipe, params) => queryPipe(pipe, params) : (pipe, params) => cachedQueryPipe(pipe, params, TTL));

const toSeriesPoint = (r: Record<string, unknown>): SeriesPoint => ({
  bucket: String(r.bucket),
  clicks: num(r.clicks), impressions: num(r.impressions), position: numOrNull(r.position), ctr: numOrNull(r.ctr),
  sessions: num(r.sessions), users: num(r.users), conversions: num(r.conversions), views: num(r.views),
  citations: num(r.citations), prompts: num(r.prompts), ai_crawls: num(r.ai_crawls), ai_visits: num(r.ai_visits),
});

/** One page's chart series at a grain, on its own: the drawer's grain switch reads only this. */
export async function readPageSeries(opts: {
  workspaceId: string; host: string | null; path: string; period: Period; granularity: 'day' | 'week' | 'month'; uncached?: boolean;
}): Promise<SeriesPoint[]> {
  const rows = await readerOf(opts.uncached)('page_series', {
    workspace_id: opts.workspaceId, host: opts.host ?? undefined, path: opts.path,
    date_from: opts.period.date_from, date_to: opts.period.date_to, granularity: opts.granularity,
  });
  return rows.map(toSeriesPoint);
}
const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

export async function readPageDetail(opts: {
  admin: Db;
  workspaceId: string;
  ctx: WorkspaceContext;
  path: string;
  period: Period;
  granularity: 'day' | 'week' | 'month';
  /** Skip the per-pipe cache: the drawer's route caches the whole payload instead. */
  uncached?: boolean;
}): Promise<PageDetail> {
  const { admin, workspaceId, ctx, path, period, granularity } = opts;
  const read = readerOf(opts.uncached);
  const host = ctx.host ?? undefined;
  const base = { workspace_id: workspaceId, host, path };
  const contentKey = host ? (path === '/' ? host : `${host}${path}`) : null;

  const [summary, series, queries, citations, bots, content, prompts, extensions] = await Promise.all([
    readPages({
      workspaceId, host: ctx.host, pipeParams: ctx.pipeParams, period, uncached: opts.uncached,
      filters: [{ field: 'url', op: 'is', text: path }], sort: 'impressions', order: 'desc', limit: 1, offset: 0,
    }).then((r) => r.rows[0] ?? null),
    readPageSeries({ workspaceId, host: ctx.host, path, period, granularity, uncached: opts.uncached }),
    read('page_queries', { ...base, ...period, limit: 100 }),
    read('page_citations', { ...base, date_from: period.date_from, date_to: period.date_to }),
    read('page_bots', { ...base, ...period }),
    contentKey
      ? admin.from('page_content').select('content, headings, word_count, last_crawled_at').eq('workspace_id', workspaceId).eq('normalized_url', contentKey).maybeSingle()
      : Promise.resolve({ data: null }),
    // The whole set rather than the ids the reads above will name: a workspace has hundreds of prompts
    // at most, and this way nothing waits on Tinybird.
    admin.from('ai_prompts').select('id, prompt_text').eq('workspace_id', workspaceId),
    runPageDetailEnrichers({ admin, workspaceId, ctx, path, period, granularity, read }),
  ]);

  const promptText = new Map(((prompts.data ?? []) as { id: string; prompt_text: string }[]).map((p) => [p.id, p.prompt_text]));
  // Past PostgREST's row cap a cited prompt can be missing from the whole set: ask for those by id.
  const missing = [...new Set(citations.map((c) => String(c.prompt_id)).filter((id) => id && !promptText.has(id)))];
  if (missing.length && (prompts.data ?? []).length >= 1000) {
    const { data } = await admin.from('ai_prompts').select('id, prompt_text').eq('workspace_id', workspaceId).in('id', missing);
    for (const p of (data ?? []) as { id: string; prompt_text: string }[]) promptText.set(p.id, p.prompt_text);
  }
  const text = (content as { data: { content: string; headings: string[] | null; word_count: number; last_crawled_at: string } | null }).data;

  return {
    ...extensions,
    path,
    host: ctx.host,
    url: host ? `https://${host}${path}` : null,
    period,
    sources: ctx.sources,
    summary,
    granularity,
    series,
    queries: queries.map((r) => ({
      query: String(r.query),
      clicks: num(r.clicks), impressions: num(r.impressions), position: numOrNull(r.position),
      clicksPrev: num(r.clicks_prev), impressionsPrev: num(r.impressions_prev), positionPrev: numOrNull(r.position_prev),
    } satisfies PageQuery)),
    queriesTotal: queries.length ? num(queries[0].total_rows) : 0,
    citations: citations.map((r) => ({
      promptId: String(r.prompt_id),
      prompt: promptText.get(String(r.prompt_id)) ?? null,
      citations: num(r.citations),
      platforms: (r.platforms as string[]) ?? [],
      avgPosition: numOrNull(r.avg_position),
      lastCited: String(r.last_cited),
    } satisfies PageCitation)),
    bots: bots.map((r) => ({
      agent: String(r.agent), platform: String(r.platform), kind: r.kind as PageBot['kind'],
      hits: num(r.hits), hitsPrev: num(r.hits_prev), lastSeen: String(r.last_seen),
    } satisfies PageBot)),
    content: text ? { markdown: text.content, headings: text.headings ?? [], wordCount: text.word_count, lastCrawledAt: text.last_crawled_at } : null,
  };
}
