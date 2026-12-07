import { route } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { bingSite } from '../../_ctx';

export const dynamic = 'force-dynamic';

const COLUMNS = 'page_url, is_page, http_status, last_crawled_at, discovery_date, document_size, anchor_count, last_inspected_at';
const SORTABLE = new Set(['page_url', 'http_status', 'last_crawled_at', 'last_inspected_at']);

/**
 * Paginated Bing per-URL index/crawl list (bing_pages). ?filter=indexed|not_indexed. Cached until the
 * next Bing sync; the list is bounded by the sync, so the count is cached with the page rather than
 * recounted on every page turn.
 */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const siteUrl = await time('site', bingSite(ws));
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(Math.max(parseInt(sp.get('limit') ?? '25', 10) || 25, 1), 200);
  const offset = Math.max(parseInt(sp.get('offset') ?? '0', 10) || 0, 0);
  const sort = SORTABLE.has(sp.get('sort') ?? '') ? (sp.get('sort') as string) : 'last_inspected_at';
  const asc = sp.get('dir') === 'asc';
  const filter = sp.get('filter');

  return time('view', withViewCache({
    workspaceId,
    domain: 'organic',
    view: 'bing-indexing-pages:v1',
    params: { site: siteUrl, limit, offset, sort, asc, filter },
    isEmpty: (v) => !v.rows.length,
    compute: async () => {
      let q = db.from('bing_pages').select(COLUMNS, { count: 'exact' })
        .eq('workspace_id', workspaceId).eq('site_url', siteUrl);
      if (filter === 'indexed') q = q.eq('is_page', true);
      if (filter === 'not_indexed') q = q.eq('is_page', false);
      const { data, count, error } = await q.order(sort, { ascending: asc, nullsFirst: false }).range(offset, offset + limit - 1);
      if (error) throw new Error(`bing pages: ${error.message}`);
      return { rows: (data ?? []) as unknown as Record<string, unknown>[], total: count ?? 0, limit, offset };
    },
  }));
});
