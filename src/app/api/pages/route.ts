import { route, RouteError } from '@/lib/route';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import { withViewCache } from '@/lib/cache/redis-cache';
import { decodeFilters, validSort, type PagesResponse } from '@/lib/pages/fields';
import { PAGES_VIEW_TTL_SECONDS, readPages, workspaceContext } from '@/lib/pages/server';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * GET /api/pages?workspace=<slug>&range=30d | date_from&date_to
 *   &filters=<json>&sort=<field>&order=asc|desc&limit&offset
 *
 * Pages's table. The workspace comes from the session's membership, never the query string, because
 * Tinybird has no row-level security. Every field name in `filters` and `sort` is checked against the
 * catalogue in lib/pages/fields before it reaches the pipe.
 *
 * The whole answer is cached under the workspace's 'pages' data version (lib/pages/server), so a warm
 * view is the membership check and one Redis read; the workspace's page context is read only on a miss.
 *
 * The period ends 2 days ago, as on the Organic pages: Search Console's last two days are still
 * filling in, and comparing them with complete days would make every page look like it is falling.
 */
export const GET = route({ cache: true }, async ({ req, db, workspaceId, time }) => {
  const sp = new URLSearchParams(req.nextUrl.searchParams);
  if (!sp.get('range') && !sp.get('date_from')) sp.set('range', '30d');
  const period = resolvePeriod(sp);
  const search = sp.get('q')?.trim();
  // The search box is a URL contains filter the chips do not show.
  const filters = [...decodeFilters(sp.get('filters')), ...(search ? [{ field: 'url' as const, op: 'contains' as const, text: search.slice(0, 200) }] : [])];
  const sort = validSort(sp.get('sort')) ?? 'impressions';
  const order = sp.get('order') === 'asc' ? 'asc' : 'desc';
  const limit = Math.min(Math.max(parseInt(sp.get('limit') ?? '50', 10) || 50, 1), 500);
  const offset = Math.max(parseInt(sp.get('offset') ?? '0', 10) || 0, 0);

  try {
    return await time('view', withViewCache<PagesResponse>({
      workspaceId,
      domain: 'pages',
      view: 'pages-table:v1',
      params: { period, filters, sort, order, limit, offset },
      ttlSeconds: PAGES_VIEW_TTL_SECONDS,
      isEmpty: (v) => !v.rows.length,
      compute: async () => {
        const ctx = await workspaceContext(db, workspaceId);
        const { rows, total } = await readPages({ workspaceId, host: ctx.host, pipeParams: ctx.pipeParams, period, filters, sort, order, limit, offset, uncached: true });
        return { rows, total, period, host: ctx.host, sources: ctx.sources };
      },
    }));
  } catch (e) {
    log.error('Pages read failed', e, { route: 'pages', workspace_id: workspaceId });
    throw new RouteError(502, 'Could not load pages. Try again in a moment.');
  }
});
