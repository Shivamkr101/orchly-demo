import { safeEqual } from '@/lib/security/safe-equal';
import { appUrl } from '@/lib/app-url';

/**
 * Bright Data tells us when an async snapshot is finished, instead of the prompt executor polling.
 *
 * The executor starts an engine scrape with /trigger and an `endpoint` webhook (triggerSinglePrompt);
 * Bright Data POSTs the finished records to WEBHOOK_PATH with `Authorization: <auth_header>` and the
 * snapshot id in `dca-collection-id`, and retries on failure. The route sends SNAPSHOT_READY_EVENT
 * and the waiting run (step.waitForEvent) collects the snapshot.
 *
 * Why: each poll is a step.sleep plus a step.run, and Inngest bills both, so polling costs about
 * ten billed executions per prompt run where the webhook costs one.
 *
 * Off unless BRIGHTDATA_WEBHOOK_SECRET is set; without it the executor polls. Set it
 * only where Bright Data can reach the app (production); local and preview deployments keep polling.
 */

export const SNAPSHOT_READY_EVENT = 'brightdata/snapshot.ready' as const;
export const WEBHOOK_PATH = '/api/webhooks/brightdata/snapshot';

/** Bright Data snapshot ids look like `sd_mw4cl6y724lqbdkec7`; anything else is not ours. */
const SNAPSHOT_ID = /^[A-Za-z0-9_-]{1,100}$/;

export function isSnapshotId(value: string | null | undefined): value is string {
  return !!value && SNAPSHOT_ID.test(value);
}

/** The delivery target for /trigger, or null when webhooks are not configured here. */
export function snapshotWebhookDelivery(
  env: Record<string, string | undefined> = process.env
): { endpoint: string; authHeader: string } | null {
  const secret = env.BRIGHTDATA_WEBHOOK_SECRET;
  if (!secret) return null;
  let origin: string;
  try {
    origin = new URL(appUrl(env)).origin;
  } catch {
    // No usable app URL: the executor polls for results instead.
    return null;
  }
  return { endpoint: `${origin}${WEBHOOK_PATH}`, authHeader: `Bearer ${secret}` };
}

/** True when a webhook request carries our secret. Always false when no secret is configured. */
export function isBrightdataWebhook(request: Request, env: Record<string, string | undefined> = process.env): boolean {
  const secret = env.BRIGHTDATA_WEBHOOK_SECRET;
  return !!secret && safeEqual(request.headers.get('authorization'), `Bearer ${secret}`);
}

/**
 * The waitForEvent condition for one snapshot. The id is validated before it is put into the
 * expression, so an id can never change what the expression means.
 */
export function snapshotReadyCondition(snapshotId: string): string {
  if (!isSnapshotId(snapshotId)) throw new Error(`Not a Bright Data snapshot id: ${snapshotId}`);
  return `async.data.snapshotId == '${snapshotId}'`;
}
