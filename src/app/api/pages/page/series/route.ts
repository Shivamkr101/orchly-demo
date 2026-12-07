import { route, RouteError } from '@/lib/route';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import { PAGES_VIEW_TTL_SECONDS, workspaceContext, normalisePath } from '@/lib/pages/server';
import { readPageSeries } from '@/lib/pages/detail-server';
import { withViewCache } from '@/lib/cache/redis-cache';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * GET /api/pages/page/series?workspace=<slug>&path=/blog/x&range=30d|date_from&date_to&granularity=week
 *
 * One page's chart series at a grain, on its own, so the drawer's grain switch reads one pipe instead
 * of the whole payload. Cached whole under the 'pages' version.
 */
export const GET = route({ cache: true }, async ({ req, db, workspaceId, time }) => {
  const sp = new URLSearchParams(req.nextUrl.searchParams);
  const rawPath = sp.get('path');
  if (!rawPath) throw new RouteError(400, 'path is required');
  if (!sp.get('range') && !sp.get('date_from')) sp.set('range', '30d');
  const g = sp.get('granularity');
  const granularity = g === 'week' || g === 'month' ? g : 'day';
  const path = normalisePath(rawPath);
  const period = resolvePeriod(sp);

  try {
    const series = await time('view', withViewCache({
      workspaceId,
      domain: 'pages',
      view: 'page-series:v1',
      params: { path, period, granularity },
      ttlSeconds: PAGES_VIEW_TTL_SECONDS,
      compute: async () => {
        const ctx = await workspaceContext(db, workspaceId);
        return readPageSeries({ workspaceId, host: ctx.host, path, period, granularity, uncached: true });
      },
    }));
    return { series, granularity };
  } catch (e) {
    log.error('Page series read failed', e, { route: 'pages/page/series', workspace_id: workspaceId });
    throw new RouteError(502, 'Could not load this chart. Try again in a moment.');
  }
});
