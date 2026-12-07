import { route, RouteError } from '@/lib/route';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import { withViewCache } from '@/lib/cache/redis-cache';
import { PAGES_VIEW_TTL_SECONDS, readFolders, workspaceContext } from '@/lib/pages/server';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** GET /api/pages/folders?workspace=<slug>&range=30d: the folder filter's options, with page counts. Cached whole. */
export const GET = route({ cache: true }, async ({ req, db, workspaceId, time }) => {
  const sp = new URLSearchParams(req.nextUrl.searchParams);
  if (!sp.get('range') && !sp.get('date_from')) sp.set('range', '30d');
  const period = resolvePeriod(sp);
  try {
    return await time('view', withViewCache({
      workspaceId,
      domain: 'pages',
      view: 'pages-folders:v1',
      params: { period },
      ttlSeconds: PAGES_VIEW_TTL_SECONDS,
      isEmpty: (v) => !v.folders.length,
      compute: async () => {
        const ctx = await workspaceContext(db, workspaceId);
        const folders = await readFolders({ workspaceId, host: ctx.host, period });
        return { folders: folders.map((f) => ({ folder: String(f.folder), pages: Number(f.pages) })) };
      },
    }));
  } catch (e) {
    log.error('Page folders read failed', e, { route: 'pages/folders', workspace_id: workspaceId });
    throw new RouteError(502, 'Could not load folders.');
  }
});
