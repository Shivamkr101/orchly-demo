import { z } from 'zod';
import { route } from '@/lib/route';
import { resolveReview } from '@/lib/brain/items';

/** POST /api/brain/items/[id]/resolve { action: keep | keep_both | dismiss }: settle an item waiting for review. */
export const POST = route({
  row: { table: 'brain_items' },
  params: z.object({ id: z.string() }),
  body: z.object({ action: z.enum(['keep', 'keep_both', 'dismiss']) }),
}, async ({ params: { id }, body, db, workspaceId, userId }) => resolveReview(db, { workspaceId, userId, id, action: body.action }));
