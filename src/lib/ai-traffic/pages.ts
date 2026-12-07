/**
 * The AI Traffic > Pages table: one row per page with its six visitor kinds and their change,
 * sorted, searched and paginated in Tinybird (ai_traffic_pages_table) so a site with thousands of
 * crawled pages is never cut off, and cached per view under the 'traffic' data version.
 */
import { queryPipe } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { pctChange, trafficWindow, windowIsLive } from './window';
import { LIVE_TTL_SECONDS } from './overview';

export interface PageBreakdownRow {
  path: string
  aiCitation: number
  aiAgent: number
  aiTraining: number
  aiIndexing: number
  searchIndexing: number
  humanReferral: number
  total: number
  aiCitationChange: number
  aiAgentChange: number
  aiTrainingChange: number
  aiIndexingChange: number
  searchIndexingChange: number
  humanReferralChange: number
  totalChange: number
}

/** Table column id -> the pipe's sort key. Anything else sorts by total. */
const PAGE_SORT_KEYS: Record<string, string> = {
  path: 'path',
  aiCitation: 'ai_citation',
  aiAgent: 'ai_agent',
  aiIndexing: 'ai_indexing',
  aiTraining: 'ai_training',
  searchIndexing: 'search_indexing',
  humanReferral: 'human_referral',
  total: 'total',
};

/** Rows per request: a table page is 10 to 100; an export asks for everything up to this. */
export const MAX_PAGE_ROWS = 10_000;

export interface PagesQuery {
  startDate?: string | null
  endDate?: string | null
  platform?: string | null
  /** A column id from PAGE_SORT_KEYS. */
  sort?: string | null
  dir?: string | null
  search?: string | null
  limit?: number
  offset?: number
  now?: number
}

/** Normalise request values into pipe params (and the cache key), dropping anything unknown. */
export function pagesParams(q: PagesQuery) {
  const window = trafficWindow(q.startDate, q.endDate, q.now);
  const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
    const x = Math.floor(Number(v));
    return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : dflt;
  };
  const search = q.search?.trim().slice(0, 200) || undefined;
  return {
    window,
    params: {
      ...window,
      ...(q.platform && q.platform !== 'all' ? { platform: q.platform } : {}),
      sort: PAGE_SORT_KEYS[q.sort ?? ''] ?? 'total',
      sort_dir: q.dir === 'asc' ? 'asc' : 'desc',
      ...(search ? { search } : {}),
      limit: clampInt(q.limit, 1, MAX_PAGE_ROWS, 25),
      offset: clampInt(q.offset, 0, 1_000_000, 0),
    },
  };
}

interface PipeRow {
  path: string; ai_citation: number; ai_agent: number; ai_training: number; ai_indexing: number;
  search_indexing: number; human_referral: number; total: number; p_ai_citation: number; p_ai_agent: number;
  p_ai_training: number; p_ai_indexing: number; p_search_indexing: number; p_human_referral: number;
  p_total: number; total_rows: number
}

const n = (v: unknown) => Number(v) || 0;

export function toPageRow(r: PipeRow): PageBreakdownRow {
  return {
    path: r.path,
    aiCitation: n(r.ai_citation),
    aiAgent: n(r.ai_agent),
    aiTraining: n(r.ai_training),
    aiIndexing: n(r.ai_indexing),
    searchIndexing: n(r.search_indexing),
    humanReferral: n(r.human_referral),
    total: n(r.total),
    aiCitationChange: pctChange(n(r.ai_citation), n(r.p_ai_citation)),
    aiAgentChange: pctChange(n(r.ai_agent), n(r.p_ai_agent)),
    aiTrainingChange: pctChange(n(r.ai_training), n(r.p_ai_training)),
    aiIndexingChange: pctChange(n(r.ai_indexing), n(r.p_ai_indexing)),
    searchIndexingChange: pctChange(n(r.search_indexing), n(r.p_search_indexing)),
    humanReferralChange: pctChange(n(r.human_referral), n(r.p_human_referral)),
    totalChange: pctChange(n(r.total), n(r.p_total)),
  };
}

export interface PagesPayload {
  pages: PageBreakdownRow[]
  /** Pages matching the filters, across every page of the table. */
  total: number
  dateRange: { start: string; end: string }
}

export async function loadAiTrafficPages(workspaceId: string, q: PagesQuery): Promise<PagesPayload> {
  const { window, params } = pagesParams(q);
  return withViewCache({
    workspaceId,
    domain: 'traffic',
    view: 'ai-traffic-pages',
    params,
    ttlSeconds: windowIsLive(window.date_to, q.now) ? LIVE_TTL_SECONDS : undefined,
    isEmpty: (v) => v.total === 0,
    compute: async () => {
      const rows = await queryPipe<PipeRow>('ai_traffic_pages_table', { workspace_id: workspaceId, ...params });
      // total_rows rides on every row; a page past the end has none, so it falls back to 0 there.
      return {
        pages: rows.map(toPageRow),
        total: n(rows[0]?.total_rows),
        dateRange: { start: window.date_from, end: window.date_to },
      };
    },
  });
}
