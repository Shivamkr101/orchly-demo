import { route, RouteError } from '@/lib/route';
import { combinedSources } from '@/lib/organic/combined';
import { cachedReader, combinedDimension } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const sources = await time('site', combinedSources(ws));
  const body = await combinedDimension({ workspaceId, ...sources }, req.nextUrl.searchParams, cachedReader);
  if ('error' in body) throw new RouteError(body.status, body.error);
  return body;
});
