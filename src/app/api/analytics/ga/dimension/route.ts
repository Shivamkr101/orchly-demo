import { route, RouteError } from '@/lib/route';
import { gaProperty } from '@/lib/ga4/dashboard';
import { cachedReader, gaDimension } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const propertyId = await time('property', gaProperty(ws, sp));
  const body = await gaDimension({ workspaceId, propertyId }, sp, cachedReader);
  if ('error' in body) throw new RouteError(body.status, body.error);
  return body;
});
