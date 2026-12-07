import { route } from '@/lib/route';
import { inngest } from '@/inngest/client';
import { isBrightdataWebhook, isSnapshotId, SNAPSHOT_READY_EVENT } from '@/lib/brightdata/snapshot-webhook';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

const logger = log.child({ route: 'brightdata-snapshot-webhook' });

/**
 * Bright Data's delivery for an async snapshot we triggered (see src/lib/brightdata/snapshot-webhook.ts).
 *
 * The body is the finished records, but it is not read: the executor downloads the snapshot itself
 * with the same parser it always used, so this route only has to say which snapshot is done. It must
 * answer within Bright Data's 30 s, and a non-2xx makes Bright Data retry, so the only failure
 * returned is the Inngest send. The event id makes those retries one event.
 */
export const POST = route({ access: 'public' }, async ({ req: request }) => {
  if (!isBrightdataWebhook(request)) return new Response('Unauthorized', { status: 401 });

  const snapshotId = request.headers.get('dca-collection-id');
  if (!isSnapshotId(snapshotId)) {
    // Not retryable: a delivery without a usable id will never have one. The run's timeout look
    // still collects the snapshot.
    logger.warn('Bright Data delivery without a snapshot id', {
      headers: [...request.headers.keys()].filter((k) => k.startsWith('dca-')),
    });
    return Response.json({ ok: false, reason: 'missing snapshot id' });
  }

  try {
    await inngest.send({ id: `bd-snapshot-${snapshotId}`, name: SNAPSHOT_READY_EVENT, data: { snapshotId } });
  } catch (error) {
    logger.error('Failed to send snapshot-ready event', { snapshotId, err: errorMessage(error) });
    return new Response('Retry later', { status: 503 });
  }
  return Response.json({ ok: true });
});
