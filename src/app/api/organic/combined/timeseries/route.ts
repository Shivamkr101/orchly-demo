import { route } from '@/lib/route';
import { combinedSources } from '@/lib/organic/combined';
import { cachedReader, combinedSeries } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const sources = await time('site', combinedSources(ws));
  return combinedSeries({ workspaceId, ...sources }, req.nextUrl.searchParams, cachedReader);
});
