import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { syncTermMap } from '@/lib/perception/grouping';
import { bumpPerceptionVersion } from '@/lib/perception/queries';
import type { TablesUpdate } from '@/types/database';

const params = z.object({ id: z.string() });

/** Rename or hide a group. A rename is locked: automatic grouping never renames it again. */
export const PATCH = route({
  params, body: z.object({ label: z.unknown(), hidden: z.unknown() }),
}, async ({ params: { id }, body, db, workspaceId }) => {
  const patch: TablesUpdate<'perception_groups'> = { updated_at: new Date().toISOString() };
  if (typeof body.label === 'string') {
    const l = body.label.trim().replace(/\s+/g, ' ');
    if (l.length < 1 || l.length > 80) throw new RouteError(400, 'A name is 1 to 80 characters.');
    patch.label = l;
    patch.label_locked = true;
  }
  if (typeof body.hidden === 'boolean') patch.hidden = body.hidden;
  const { data, error } = await db.from('perception_groups').update(patch).eq('id', id).eq('workspace_id', workspaceId).select('id, label, hidden').maybeSingle();
  if (error) {
    if (error.code === '23505') throw new RouteError(409, 'Another one already has that name. Merge them instead.');
    throw new Error(error.message);
  }
  if (!data) throw new RouteError(404, 'Not found');
  await syncTermMap(db, workspaceId, { groupIds: [id] });
  await bumpPerceptionVersion(workspaceId);
  return envelope(data);
});

/** Delete a group: its terms become unassigned (kept, and movable later), its best-for prompt goes. */
export const DELETE = route({ params }, async ({ params: { id }, db, workspaceId }) => {
  const { data: terms } = await db.from('perception_terms').select('term_key').eq('workspace_id', workspaceId).eq('group_id', id);
  const { error } = await db.from('perception_groups').delete().eq('id', id).eq('workspace_id', workspaceId);
  if (error) throw new Error(error.message);
  const keys = (terms ?? []).map((t) => t.term_key);
  if (keys.length) await syncTermMap(db, workspaceId, { termKeys: keys });
  await bumpPerceptionVersion(workspaceId);
  return envelope({ deleted: id });
});
