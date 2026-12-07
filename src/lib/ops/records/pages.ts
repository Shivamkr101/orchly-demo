/**
 * The site's pages as records (Page 360): the list with every source's numbers side by side, one
 * page in depth, and the sitemap. The same rows, filters and sorts a person uses on the Pages page,
 * so "which pages lost AI citations" means the same thing whoever asks it.
 */
import { z } from 'zod';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import { allMetrics, QUICK_FILTERS, validFilter, validSort, type Filter } from '@/lib/pages/fields';
import { normalisePath, readPages, workspaceContext } from '@/lib/pages/server';
import { readPageDetail } from '@/lib/pages/detail-server';
import { describePageDetail } from '@/lib/pages/extensions';
import { defineOp } from '../define';
import { OpError } from '../types';
import { decodeCursor, offsetOf, offsetPage, pageOf, pgKeyOf, pgKeyset } from '../paging';
import { LIMIT, type RecordPage } from './contract';

const round = (v: number | null | undefined) => (v == null ? null : Math.round(v * 10) / 10);
const DAYS = z.number().int().min(7).max(480).optional().describe('Period length ending two days ago. Default 30.');

export const listPagesOp = defineOp({
  name: 'list_pages',
  title: 'List pages',
  risk: 'read',
  access: 'site_content',
  description:
    'Pages with Search Console, GA4, AI search and Site Health numbers, vs the previous period. Filter any metric by value, change ' +
    '(% for counts, points for rates) or previous value, e.g. citations_trend lte -20, position between 4 and 15. For "which pages are declining, not cited, worth refreshing".',
  input: z.object({
    filters: z.array(z.object({
      field: z.string().describe(`A metric (${allMetrics().map((m) => m.key).join(', ')}), optionally suffixed _trend (change) or _prev (previous period); or "url" / "folder".`),
      op: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between', 'rising', 'falling', 'new', 'lost', 'contains', 'not_contains', 'starts_with', 'is', 'is_not']),
      value: z.number().optional(),
      value2: z.number().optional().describe('Upper bound for between.'),
      text: z.string().optional().describe('For url / folder filters.'),
    })).optional(),
    preset: z.enum(QUICK_FILTERS.map((q) => q.id) as [string, ...string[]]).optional()
      .describe(`A ready filter set: ${QUICK_FILTERS.map((q) => `${q.id} (${q.description})`).join('; ')}.`),
    sort: z.string().optional().describe('A metric field, as in filters. Default impressions.'),
    order: z.enum(['asc', 'desc']).optional(),
    days: DAYS,
    ...LIMIT,
  }),
  page: '/pages',
  execute: async (input, ctx): Promise<RecordPage> => {
    const preset = QUICK_FILTERS.find((q) => q.id === input.preset);
    const filters = [...(preset?.filters ?? []), ...(input.filters ?? []).map(validFilter).filter((f): f is Filter => !!f)];
    const sort = validSort(input.sort) ?? preset?.sort?.field ?? 'impressions';
    const order = input.order ?? preset?.sort?.order ?? 'desc';
    const limit = input.limit ?? 25;
    const bound = { k: 'pages', filters, sort, order, d: input.days ?? 30 };
    const offset = offsetOf(input.cursor, bound);
    const period = resolvePeriod(new URLSearchParams({ range: `${input.days ?? 30}d` }));
    const wctx = await workspaceContext(ctx.db, ctx.workspaceId);
    const { rows, total } = await readPages({
      workspaceId: ctx.workspaceId, host: wctx.host, pipeParams: wctx.pipeParams, period, filters, sort, order, limit: limit + 1, offset,
    });
    const keep = allMetrics().filter((m) => wctx.sources[m.source]).map((m) => m.key);
    const shaped = rows.map((r) => ({
      path: r.path,
      ...Object.fromEntries(keep.flatMap((k) => {
        const t = r.values[`${k}_trend`];
        return [[k, round(r.values[k])], ...(t == null ? [] : [[`${k}_change`, round(t)]])];
      })),
    }));
    return { kind: 'pages', site: wctx.host, period, connected: wctx.sources, filters_applied: filters, total, ...offsetPage(shaped, offset, limit, bound) };
  },
});

export const inspectPageOp = defineOp({
  name: 'inspect_page',
  title: 'Read a page',
  risk: 'read',
  access: 'site_content',
  // The excerpt is crawled text, and a site can be spam-injected.
  thirdPartyContent: true,
  description:
    'One page by URL: totals and change per source, top queries, prompts citing it, AI bots, and its latest audit with every failed check.',
  input: z.object({
    url: z.string().describe('The page URL or path, e.g. https://example.com/blog/x or /blog/x.'),
    days: DAYS,
  }),
  page: '/pages',
  execute: async (input, ctx) => {
    const wctx = await workspaceContext(ctx.db, ctx.workspaceId);
    const period = resolvePeriod(new URLSearchParams({ range: `${input.days ?? 30}d` }));
    const d = await readPageDetail({ admin: ctx.db, workspaceId: ctx.workspaceId, ctx: wctx, path: normalisePath(input.url), period, granularity: 'week' });
    const v = d.summary?.values ?? {};
    const extra = describePageDetail(d);
    const pick = (k: string) => (v[k] == null ? null : { value: round(v[k]), change: round(v[`${k}_trend`]) });
    return {
      url: d.url,
      period: d.period,
      connected: d.sources,
      found: !!d.summary || extra.found,
      search_console: d.sources.gsc ? { clicks: pick('clicks'), impressions: pick('impressions'), position: pick('position'), ctr: pick('ctr') } : 'not connected',
      ga4: d.sources.ga4 ? { sessions: pick('sessions'), users: pick('users'), conversions: pick('conversions') } : 'not connected',
      ai_search: { citations: pick('citations'), citing_prompts: pick('prompts'), ai_crawls: pick('ai_crawls'), ai_referrals: pick('ai_visits') },
      top_queries: d.queries.slice(0, 15).map((q) => ({ query: q.query, clicks: q.clicks, impressions: q.impressions, position: q.position })),
      queries_total: d.queriesTotal,
      citing_prompts: d.citations.slice(0, 15).map((c) => ({ prompt: c.prompt, citations: c.citations, platforms: c.platforms })),
      ai_bots: d.bots.slice(0, 10).map((b) => ({ visitor: b.agent, kind: b.kind, visits: b.hits, previous: b.hitsPrev })),
      ...extra.fields,
      text_excerpt: d.content ? d.content.markdown.slice(0, 3000) : null,
    };
  },
});

export const listSitemapOp = defineOp({
  name: 'list_sitemap',
  title: 'List sitemap URLs',
  risk: 'read',
  access: 'site_content',
  description: 'Sitemap URLs with title and description, highest priority first: for internal links and what is already covered.',
  input: z.object({
    contains: z.string().max(200).optional().describe('Only URLs containing this, e.g. "/blog/"'),
    ...LIMIT,
  }),
  page: '/pages',
  execute: async (input, ctx): Promise<RecordPage> => {
    const limit = input.limit ?? 100;
    const bound = { k: 'sitemap', c: input.contains ?? null };
    let q = ctx.db.from('sitemap_urls').select('id, url, title, description, priority').eq('workspace_id', ctx.workspaceId).eq('is_active', true);
    if (input.contains) q = q.ilike('url', `%${input.contains.replace(/[%_]/g, '')}%`);
    q = pgKeyset(q, 'priority', 'desc', decodeCursor(input.cursor, bound, 2));
    const { data, error } = await q.limit(limit + 1);
    if (error) throw new OpError('unavailable', 'The sitemap could not be read right now.', undefined, 'Retry shortly.');
    const page = pageOf((data ?? []) as Array<Record<string, unknown>>, limit, pgKeyOf('priority'), bound);
    return {
      kind: 'sitemap',
      ...page,
      rows: page.rows.map(({ id: _id, priority: _p, ...r }) => r),
      ...(!page.rows.length && !input.cursor ? { note: input.contains ? 'No sitemap URL contains that.' : 'No sitemap pages have been synced for this workspace yet.' } : {}),
    };
  },
});
