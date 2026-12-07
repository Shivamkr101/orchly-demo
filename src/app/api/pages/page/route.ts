import { route, RouteError } from '@/lib/route';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import { workspaceContext, normalisePath } from '@/lib/pages/server';
import { readPageDetail } from '@/lib/pages/detail-server';
import { withViewCache } from '@/lib/cache/redis-cache';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/*
 * Two minutes, not the table's fifteen: "Add page to audit" and a finished crawl change this payload
 * and bump nothing, and the drawer re-reads it about 90 seconds after an audit request.
 */
const DETAIL_TTL_SECONDS = 120;

/**
 * GET /api/pages/page?workspace=<slug>&path=/blog/x&range=30d|date_from&date_to&granularity=day
 *
 * One page, every source: the page drawer's payload (lib/pages/detail.ts), with the daily chart. The
 * drawer asks /api/pages/page/series for another grain. The workspace comes from membership, never the
 * query string; the path is normalised to the shared page key. Cached whole; the pipes underneath are
 * read uncached.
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
    return await time('view', withViewCache({
      workspaceId,
      domain: 'pages',
      view: 'page-detail:v1',
      params: { path, period, granularity },
      ttlSeconds: DETAIL_TTL_SECONDS,
      emptyTtlSeconds: DETAIL_TTL_SECONDS,
      isEmpty: () => false,
      compute: async () => {
        const ctx = await workspaceContext(db, workspaceId);
        return readPageDetail({ admin: db, workspaceId, ctx, path, period, granularity, uncached: true });
      },
    }));
  } catch (e) {
    log.error('Page detail read failed', e, { route: 'pages/page', workspace_id: workspaceId });
    throw new RouteError(502, 'Could not load this page. Try again in a moment.');
  }
});
