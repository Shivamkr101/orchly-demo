/**
 * Retires cached AI Traffic answers when visits land. Bumping 'traffic' on every hit would make the
 * cache useless on a busy site, so only the first ingest in a five-minute window bumps (an atomic SET
 * NX EX, once across instances). Later visits ride the next bump or the view's own five-minute life
 * (LIVE_TTL_SECONDS), so a visit is on screen within five to ten minutes.
 */
import { bumpDataVersion, claimOnce } from '@/lib/cache/redis-cache';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

export const TRAFFIC_BUMP_INTERVAL_SECONDS = 300;

/** Bump the 'traffic' data version for each workspace, at most once per interval each. Never throws. */
export async function noteTrafficIngest(workspaceIds: Iterable<string>): Promise<void> {
  const unique = [...new Set([...workspaceIds].filter(Boolean))];
  await Promise.all(unique.map(async (ws) => {
    try {
      if (await claimOnce(`dvthrottle:traffic:${ws}`, TRAFFIC_BUMP_INTERVAL_SECONDS)) {
        await bumpDataVersion(ws, 'traffic');
      }
    } catch (e) {
      log.warn('AI traffic data version bump failed', { workspace_id: ws, err: errorMessage(e) });
    }
  }));
}
