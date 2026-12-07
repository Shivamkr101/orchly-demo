import { route } from '@/lib/route';
import { combinedSources } from '@/lib/organic/combined';
import { combinedGroupTable } from '@/lib/organic/groups';

export const dynamic = 'force-dynamic';

/** Combined (GSC + GA4) "group by Content Group" view: both platforms per group, side by side. */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sources = await time('site', combinedSources(ws));
  return time('view', combinedGroupTable({ workspaceId, ...sources, admin: db }, req.nextUrl.searchParams));
});
