import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import { inngest } from '@/inngest/client';
import { gscSite } from '@/lib/gsc/dashboard';

/**
 * Run the URL inspection now, instead of waiting for the 05:00 UTC scheduler.
 *
 * The Indexing tab is empty until that cron fires, so someone connecting at 06:00 stares at "no
 * pages inspected yet" for 23 hours with no way to tell whether it is broken or just early. The
 * work is already an event, so this only has to send it.
 *
 * Rate-limited per workspace: inspection burns Google's URL Inspection quota (a few thousand a
 * day), and a button people can hammer would spend it on repeats of the same pages.
 */
const COOLDOWN_MINUTES = 15;

export const POST = route({}, async ({ req, ws, db, workspaceId }) => {
  const siteUrl = await gscSite(ws, req.nextUrl.searchParams);

  // A run started within the cooldown means one is either in flight or just finished; either way a
  // second pass would inspect the same URLs and spend quota for nothing.
  const { data: recent } = await db
    .from('gsc_pages')
    .select('last_inspected_at')
    .eq('workspace_id', workspaceId)
    .not('last_inspected_at', 'is', null)
    .order('last_inspected_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const lastAt = recent?.last_inspected_at;
  if (lastAt) {
    const minsAgo = (Date.now() - new Date(lastAt).getTime()) / 60000;
    if (minsAgo < COOLDOWN_MINUTES) {
      return NextResponse.json(
        {
          started: false,
          reason: 'cooldown',
          message: `An inspection ran ${Math.max(1, Math.round(minsAgo))} minutes ago. Results appear within a few minutes.`,
        },
        { status: 429 },
      );
    }
  }

  await inngest.send({ name: 'gsc/indexing.sync', data: { workspaceId, siteUrl } });

  return {
    started: true,
    message: 'Checking your pages with Google. Results appear here in a few minutes.',
  };
});
