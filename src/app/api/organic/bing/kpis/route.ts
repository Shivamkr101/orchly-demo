import { route } from '@/lib/route';
import { bingSite } from '../_ctx';
import { bingKpis, cachedReader } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const siteUrl = await time('site', bingSite(ws));
  return bingKpis({ workspaceId, siteUrl }, req.nextUrl.searchParams, cachedReader);
});
