import { route, RouteError } from '@/lib/route';
import { gscSite, resolvePeriod } from '@/lib/gsc/dashboard';
import { readIndexingOverview } from '@/lib/gsc/indexing-read';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * The Indexing tab in one read: coverage summary (latest snapshot), the daily series for the stacked
 * chart, and the by-section rollup. Cached until the next inspection lands (lib/gsc/indexing-read).
 */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const siteUrl = await time('site', gscSite(ws, sp));
  const { date_from, date_to } = resolvePeriod(sp);
  try {
    return await time('view', readIndexingOverview(db, workspaceId, siteUrl, { date_from, date_to }));
  } catch (e) {
    log.error('GSC indexing read failed', e, { route: 'organic/gsc/indexing', workspace_id: workspaceId });
    throw new RouteError(500, 'Could not load indexing. Try again in a moment.');
  }
});
