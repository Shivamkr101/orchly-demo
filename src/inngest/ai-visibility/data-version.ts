/**
 * One data-version bump per landed execution batch, per workspace. Answers land in a burst (the
 * orchestrator releases a workspace's prompts together), so the debounce waits for two quiet minutes,
 * capped at ten so a steady trickle still refreshes, then bumps once. Views keyed by the old version
 * become unreachable and recompute on their next read.
 */
import { inngest } from '../client';
import { VISIBILITY_LANDED_EVENT, bumpVisibilityVersion } from '@/lib/ai-visibility/data-version';

export const visibilityDataVersion = inngest.createFunction(
  {
    id: 'ai-visibility-data-version',
    name: 'AI Visibility - bump data version after a batch lands',
    debounce: { key: 'event.data.workspaceId', period: '2m', timeout: '10m' },
    retries: 2,
  },
  { event: VISIBILITY_LANDED_EVENT },
  async ({ event, step }) => {
    const workspaceId = String(event.data?.workspaceId ?? '');
    if (!workspaceId) return { skipped: true };
    await step.run('bump', () => bumpVisibilityVersion(workspaceId));
    return { workspaceId };
  },
);
