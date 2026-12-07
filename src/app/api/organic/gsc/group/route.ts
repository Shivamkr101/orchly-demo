import { route, RouteError } from '@/lib/route';
import { gscSite } from '@/lib/gsc/dashboard';
import { gscGroupTable } from '@/lib/organic/groups';

export const dynamic = 'force-dynamic';

/** "Group by" view: one row per topic cluster (Keywords) or content group (Pages), one pipe call. */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const siteUrl = await time('site', gscSite(ws, sp));
  const by = sp.get('by');
  if (by !== 'cluster' && by !== 'group') throw new RouteError(400, 'by must be cluster|group');
  return time('view', gscGroupTable({ workspaceId, siteUrl, admin: db }, sp, by));
});
