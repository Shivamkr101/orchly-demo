/**
 * API Route: change which tags prompts wear.
 *   POST { workspace_id, prompt_ids, set }          replace tags on the given prompts
 *   POST { workspace_id, prompt_ids, add, remove }  add/remove across many prompts in one statement
 */

import { z } from 'zod';
import { route } from '@/lib/route';
import { assignTags } from '@/lib/ai-visibility/prompt-tag-store';
import { runAfter } from '@/lib/cache/redis-cache';
import { bumpVisibilityVersion } from '@/lib/ai-visibility/data-version';

export const POST = route({ body: z.record(z.unknown()) }, async ({ body, db, workspaceId }) => {
  const updated = await assignTags(db, workspaceId, body);
  // Tag-filtered views are cached by the filter, so a relabel must retire them.
  runAfter(bumpVisibilityVersion(workspaceId));
  return { updated };
});
