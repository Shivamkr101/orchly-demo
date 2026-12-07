import { route } from '@/lib/route';
import { gaProperty } from '@/lib/ga4/dashboard';
import { cachedReader, gaEvents } from '@/lib/organic/views';

export const dynamic = 'force-dynamic';

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const propertyId = await time('property', gaProperty(ws, sp));
  return gaEvents({ workspaceId, propertyId }, sp, cachedReader);
});
