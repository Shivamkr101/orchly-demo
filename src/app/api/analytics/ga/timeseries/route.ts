import { route } from '@/lib/route';
import { gaProperty } from '@/lib/ga4/dashboard';
import { cachedReader, gaSeries } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const propertyId = await time('property', gaProperty(ws, sp));
  return gaSeries({ workspaceId, propertyId }, sp, cachedReader);
});
