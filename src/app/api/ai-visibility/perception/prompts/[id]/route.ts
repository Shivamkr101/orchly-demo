import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { bumpPerceptionVersion } from '@/lib/perception/queries';
import type { TablesUpdate } from '@/types/database';

const params = z.object({ id: z.string() });

/** Edit a prompt's text or switch it on/off. Editing makes it the user's (regeneration keeps it). */
export const PATCH = route({
  params, body: z.object({ text: z.unknown(), enabled: z.unknown() }),
}, async ({ params: { id }, body, db, workspaceId }) => {
  const patch: TablesUpdate<'perception_prompts'> = {};
  if (typeof body.text === 'string') {
    const t = body.text.trim();
    if (t.length < 8 || t.length > 500) throw new RouteError(400, 'A prompt is 8 to 500 characters.');
    patch.text = t;
    patch.origin = 'user';
  }
  if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
  if (!Object.keys(patch).length) throw new RouteError(400, 'Nothing to change');
  const { data, error } = await db.from('perception_prompts').update(patch).eq('id', id).eq('workspace_id', workspaceId).select('*').maybeSingle();
  if (error) {
    if (error.code === '23505') throw new RouteError(409, 'That prompt is already in the set.');
    throw new Error(error.message);
  }
  if (!data) throw new RouteError(404, 'Prompt not found');
  await bumpPerceptionVersion(workspaceId);
  return envelope(data);
});

export const DELETE = route({ params }, async ({ params: { id }, db, workspaceId }) => {
  const { error } = await db.from('perception_prompts').delete().eq('id', id).eq('workspace_id', workspaceId);
  if (error) throw new Error(error.message);
  await bumpPerceptionVersion(workspaceId);
  return envelope({ deleted: id });
});
