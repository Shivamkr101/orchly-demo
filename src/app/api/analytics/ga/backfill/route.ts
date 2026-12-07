import { route } from '@/lib/route';
import { gaProperty } from '@/lib/ga4/dashboard';
import { inngest } from '@/inngest/client';

export const dynamic = 'force-dynamic';

// Kick off a first-time / on-demand GA4 backfill for the workspace's property (Inngest ga/backfill.requested).
// Called right after a GA4 property is connected; the daily cron also self-heals never-synced properties.
// manual:true clears any give-up state, so reconnecting is how a property the scheduler abandoned comes back.
export const POST = route({}, async ({ req, ws, workspaceId }) => {
  const propertyId = await gaProperty(ws, req.nextUrl.searchParams);
  await inngest.send({ name: 'ga/backfill.requested', data: { workspaceId, propertyId, manual: true } });
  return { ok: true, workspaceId, propertyId };
});
