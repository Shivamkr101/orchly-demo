/**
 * Whether a load of a shared report counts as a view: the first from each viewer in 24 hours does,
 * reloads (and the PDF renderer's page loads) do not. A viewer is a keyed hash of the report and
 * the caller's IP, kept in Redis, so no address is stored. Without Redis or an IP every load counts.
 */
import { createHmac } from 'node:crypto';
import { getRedis } from '@/lib/cache/redis-cache';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

const VIEW_WINDOW_SECONDS = 24 * 60 * 60;

export async function isNewView(reportId: string, ip: string | null): Promise<boolean> {
  const redis = getRedis();
  const secret = process.env.VISITOR_HASH_SECRET;
  if (!redis || !ip || !secret) return true;
  const viewer = createHmac('sha256', secret).update(`${reportId}:${ip}`).digest('hex').slice(0, 32);
  try {
    return (await redis.set(`orchly:report-view:${viewer}`, 1, { nx: true, ex: VIEW_WINDOW_SECONDS })) === 'OK';
  } catch (e) {
    log.warn('report view dedupe unavailable, counting the load', { error: errorMessage(e) });
    return true;
  }
}
