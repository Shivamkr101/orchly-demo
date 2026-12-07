/**
 * Work that starts when onboarding saves something, registered by paid features from
 * ee/onboarding-server.ts. The community edition registers none.
 */
import { createRegistry } from '@/lib/edition/registry';
import { log } from '@/lib/log';

interface SavedCompetitor {
  name: string;
  domain: string;
  website: string;
}

/** The competitors step was saved: the workspace's competitor set is now `competitors`. */
export interface CompetitorsSaved {
  workspaceId: string;
  competitors: SavedCompetitor[];
}

export const onCompetitorsSaved = createRegistry<(event: CompetitorsSaved) => Promise<void>>();

/** Run every registered hook in turn. Each is best effort: a failure is logged, never thrown. */
export async function runCompetitorsSavedHooks(event: CompetitorsSaved): Promise<void> {
  for (const hook of onCompetitorsSaved.list()) {
    try {
      await hook(event);
    } catch (e) {
      await log.error('onboarding competitors hook failed', e, { workspace_id: event.workspaceId });
    }
  }
}
