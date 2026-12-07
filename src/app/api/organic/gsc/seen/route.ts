import { route } from '@/lib/route';
import { gscSite, resolveSegmentParams } from '@/lib/gsc/dashboard';
import { cachedReader, gscSeen } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

/** First / last day with impressions for a ranking card's keywords: ?queries=a|b|c&mode=new|lost. */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const siteUrl = await time('site', gscSite(ws, sp));
  const seg = await time('seg', resolveSegmentParams(db, workspaceId, sp));
  return time('seen', gscSeen({ workspaceId, siteUrl }, sp, seg, cachedReader));
});
