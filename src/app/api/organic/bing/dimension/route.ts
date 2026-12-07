import { route } from '@/lib/route';
import { bingSite } from '../_ctx';
import { bingDimension, cachedReader } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

/** Bing has only query + page dimensions (no country/device). ?dim=query|page, plus the bar's text filters. */
export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const siteUrl = await time('site', bingSite(ws));
  return bingDimension({ workspaceId, siteUrl }, req.nextUrl.searchParams, cachedReader);
});
