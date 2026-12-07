import { z } from 'zod';
import { route } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { removeItems, updateItem, type ItemPatch } from '@/lib/brain/items';

const row = { table: 'brain_items' } as const;
const params = z.object({ id: z.string() });
const EDITABLE = ['content', 'section', 'group', 'group_id', 'kind', 'status', 'fact_check', 'steers', 'review_at', 'sort'] as const;

/** PATCH /api/brain/items/[id]: change wording, section, group, status, fact-checking, or a priority's date. */
export const PATCH = route({
  row, params, body: z.record(z.unknown()),
}, async ({ params: { id }, body, db, workspaceId, userId }) => {
  // Changed content is re-embedded.
  if ('content' in body) {
    const limited = await limitSpend('embed', { userId, workspaceId });
    if (limited) return limited;
  }
  // updateItem validates each field it accepts.
  const patch = Object.fromEntries(EDITABLE.filter((k) => k in body).map((k) => [k, body[k]])) as ItemPatch;
  return { item: await updateItem(db, { workspaceId, userId, id, patch }) };
});

/** DELETE /api/brain/items/[id] */
export const DELETE = route({ row, params }, async ({ params: { id }, db, workspaceId, userId }) =>
  removeItems(db, { workspaceId, userId, ids: [id] }));
