import { route, RouteError } from '@/lib/route';
import { gscSite } from '@/lib/gsc/dashboard';
import { INDEXING_SORTABLE, readIndexingPages } from '@/lib/gsc/indexing-read';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** One page of the Indexing tab's URL list (gsc_pages), optionally one coverage state. Totals come from the summary. */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const siteUrl = await time('site', gscSite(ws, sp));
  const sort = sp.get('sort') ?? '';
  try {
    return await time('view', readIndexingPages(db, workspaceId, siteUrl, {
      status: sp.get('status') || null,
      sort: INDEXING_SORTABLE.has(sort) ? sort : 'impressions',
      asc: sp.get('dir') === 'asc',
      limit: Math.min(Math.max(parseInt(sp.get('limit') ?? '25', 10) || 25, 1), 200),
      offset: Math.max(parseInt(sp.get('offset') ?? '0', 10) || 0, 0),
      // The indexing chart's period, so the impressions match the window on screen.
      range: /^\d+d$/.test(sp.get('range') ?? '') ? (sp.get('range') as string) : '30d',
    }));
  } catch (e) {
    log.error('GSC indexing pages read failed', e, { route: 'organic/gsc/indexing/pages', workspace_id: workspaceId });
    throw new RouteError(500, 'Could not load pages. Try again in a moment.');
  }
});
