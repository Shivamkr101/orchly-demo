import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import { inngest } from '@/inngest/client';

/**
 * Run the Bing sync now, instead of waiting for the 06:00 UTC cron.
 *
 * Mirrors the Google side (/api/organic/indexing/run). Bing's sync had no event trigger at all, so
 * one was added alongside its cron rather than duplicating the function.
 */
const COOLDOWN_MINUTES = 15;

export const POST = route({}, async ({ db, workspaceId }) => {
  // Not connected, or no site chosen: nothing to sync, and saying so beats a spinner.
  const { data: cfg } = await db
    .from('bing_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .limit(1)
    .maybeSingle();
  if (!cfg?.site_url) {
    return NextResponse.json(
      { started: false, message: 'Connect Bing Webmaster Tools and choose a site first.' },
      { status: 400 },
    );
  }

  // A sync within the cooldown is either running or just finished; a second pass would re-fetch
  // the same days for nothing.
  const { data: status } = await db
    .from('bing_sync_status')
    .select('last_synced_at')
    .eq('workspace_id', workspaceId)
    .limit(1)
    .maybeSingle();

  const lastAt = status?.last_synced_at;
  if (lastAt) {
    const minsAgo = (Date.now() - new Date(lastAt).getTime()) / 60000;
    if (minsAgo < COOLDOWN_MINUTES) {
      return NextResponse.json(
        {
          started: false,
          reason: 'cooldown',
          message: `Bing was synced ${Math.max(1, Math.round(minsAgo))} minutes ago. Results appear within a few minutes.`,
        },
        { status: 429 },
      );
    }
  }

  await inngest.send({ name: 'bing/sync.requested', data: { workspaceId } });

  return {
    started: true,
    message: 'Fetching your pages from Bing. Results appear here in a few minutes.',
  };
});
