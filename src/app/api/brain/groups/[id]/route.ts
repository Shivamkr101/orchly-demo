import { z } from 'zod';
import { route } from '@/lib/route';
import { deleteGroup, updateGroup } from '@/lib/brain/items';

const row = { table: 'brain_groups', param: 'id' } as const;
const params = z.object({ id: z.string() });

/** PATCH /api/brain/groups/[id] { name?, sort? } */
export const PATCH = route({
  row, params, body: z.object({ name: z.string().optional(), sort: z.number().optional() }),
}, async ({ params: { id }, body, db, workspaceId }) => ({ group: await updateGroup(db, { workspaceId, id, ...body }) }));

/** DELETE /api/brain/groups/[id]: its items stay, ungrouped. */
export const DELETE = route({ row, params }, async ({ params: { id }, db, workspaceId }) => {
  await deleteGroup(db, { workspaceId, id });
  return { ok: true };
});
