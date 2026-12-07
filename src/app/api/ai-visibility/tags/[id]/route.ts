/**
 * API Route: one prompt tag.
 *   PATCH  { workspace_id, name?, color? }  rename or recolour
 *   DELETE ?workspace_id=                   delete; the tag comes off every prompt automatically
 */

import { z } from 'zod';
import { route } from '@/lib/route';
import { deleteTag, updateTag } from '@/lib/ai-visibility/prompt-tag-store';

const params = z.object({ id: z.string() });

export const PATCH = route({ params, body: z.record(z.unknown()) }, async ({ params: { id }, body, db, workspaceId }) =>
  ({ tag: await updateTag(db, workspaceId, id, body) }));

export const DELETE = route({ params }, async ({ params: { id }, db, workspaceId }) => {
  await deleteTag(db, workspaceId, id);
  return { ok: true };
});
