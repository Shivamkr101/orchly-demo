import { route, RouteError } from '@/lib/route';
import { gscSite, resolveSegmentParams } from '@/lib/gsc/dashboard';
import { cachedReader, gscDimension } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const siteUrl = await time('site', gscSite(ws, sp));
  const seg = await time('seg', resolveSegmentParams(db, workspaceId, sp));
  const body = await gscDimension({ workspaceId, siteUrl }, sp, seg, cachedReader);
  if ('error' in body) throw new RouteError(body.status, body.error);
  return body;
});
