import { route } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { envelope } from '@/lib/perception/api';
import { generatePerceptionPrompts } from '@/lib/perception/generate';
import { bumpPerceptionVersion } from '@/lib/perception/queries';

export const maxDuration = 120;

/** Rewrite the automatic prompts from the current brand, competitors and facts. The user's own prompts stay. */
export const POST = route({}, async ({ db, workspaceId, userId }) => {
  const limited = await limitSpend('model', { userId, workspaceId });
  if (limited) return limited;
  const out = await generatePerceptionPrompts(db, workspaceId, { replace: true });
  await bumpPerceptionVersion(workspaceId);
  return envelope(out);
});
