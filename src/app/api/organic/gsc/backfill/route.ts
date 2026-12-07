import { route } from '@/lib/route';
import { gscSite } from '@/lib/gsc/dashboard';
import { inngest } from '@/inngest/client';

export const dynamic = 'force-dynamic';

// Kick off a first-time / on-demand backfill for the workspace's GSC site (Inngest gsc/backfill.requested).
// Called right after a GSC site is connected; the daily cron also self-heals never-synced sites.
// manual:true clears any give-up state, so reconnecting is how a site the scheduler abandoned comes back.
export const POST = route({}, async ({ req, ws, workspaceId }) => {
  const siteUrl = await gscSite(ws, req.nextUrl.searchParams);
  await inngest.send({ name: 'gsc/backfill.requested', data: { workspaceId, siteUrl, manual: true } });
  return { ok: true, workspaceId, siteUrl };
});
