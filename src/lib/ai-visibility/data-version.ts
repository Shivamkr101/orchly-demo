/**
 * Freshness for AI-visibility views, cached under the 'visibility' data version. Bumping per answer
 * would retire every view hundreds of times per batch, so each answer only SIGNALS and the
 * ai-visibility-data-version function bumps once the workspace's batch goes quiet. Page 360 and
 * Shopping read the same executions, so their versions move with it.
 */
import { inngest } from '@/inngest/client';
import { bumpDataVersion, type DataDomain } from '@/lib/cache/redis-cache';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

export const VISIBILITY_LANDED_EVENT = 'ai-visibility/data-landed';

/** The domains an AI answer feeds. */
const VISIBILITY_FED_DOMAINS: DataDomain[] = ['visibility', 'pages', 'shopping'];

/** Fire-and-forget: an answer for this workspace has landed in Tinybird. Never throws. */
export function signalVisibilityDataLanded(workspaceId: string | null | undefined): void {
  if (!workspaceId) return;
  // Without the signal the cached views still refresh at their TTL.
  inngest.send({ name: VISIBILITY_LANDED_EVENT, data: { workspaceId } }).catch((e: unknown) =>
    log.warn('visibility data-landed signal failed', { workspace_id: workspaceId, error: errorMessage(e) }));
}

/** Retire every cached view fed by AI answers, now. For user edits that change what a view shows. */
export async function bumpVisibilityVersion(workspaceId: string): Promise<void> {
  await Promise.all(VISIBILITY_FED_DOMAINS.map((d) => bumpDataVersion(workspaceId, d)));
}
