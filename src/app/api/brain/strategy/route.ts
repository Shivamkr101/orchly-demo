import { z } from 'zod';
import { route } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { addPriorities } from '@/lib/brain/learn';

export const maxDuration = 60;

/** POST /api/brain/strategy { workspace_id, text }: free-form lines about focus, split into dated priorities. */
export const POST = route({
  body: z.object({ text: z.string().nullish().transform((v) => v ?? '') }),
}, async ({ body, db, workspaceId, userId }) =>
  (await limitSpend('model', { userId, workspaceId })) ?? addPriorities(db, { workspaceId, userId, text: body.text }));
