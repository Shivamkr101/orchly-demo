import { bumpDataVersion, claimOnce } from '@/lib/cache/redis-cache';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

/**
 * New shopping rows retire the cached Shopping views (the 'shopping' data version), at most once per
 * THROTTLE_SECONDS per workspace. A prompt run lands dozens of executions within a few minutes, and
 * one bump per execution would recompute every view dozens of times for nothing.
 *
 * Leading edge only: rows landing inside the window after a bump show once the next bump comes, or
 * when the view's TTL runs out (SHOPPING_VIEW_TTL_SECONDS, an hour). Never throws.
 */
const THROTTLE_SECONDS = 180;

export async function bumpShoppingDataVersion(workspaceId: string): Promise<void> {
  if (!workspaceId) return;
  try {
    if (await claimOnce(`dvbump:shopping:${workspaceId}`, THROTTLE_SECONDS)) await bumpDataVersion(workspaceId, 'shopping');
  } catch (e) {
    log.warn('shopping data version bump failed', { workspace_id: workspaceId, error: errorMessage(e) });
  }
}
