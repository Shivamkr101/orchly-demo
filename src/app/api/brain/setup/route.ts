import { route } from '@/lib/route';
import { inngest } from '@/inngest/client';

/**
 * POST /api/brain/setup { workspace_id }: build the workspace's Brand Brain from its website, in the
 * background (inngest brain-setup, lib/brain/onboard.ts). Onboarding calls it once the website is saved
 * and moves on without waiting; safe to repeat.
 */
export const POST = route({}, async ({ workspaceId }) => {
  await inngest.send({ name: 'brain/setup', data: { workspaceId } });
  return { queued: true };
});
