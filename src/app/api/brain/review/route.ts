import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { resolveAllFrom } from '@/lib/brain/items';

/**
 * POST /api/brain/review { workspace_id, file_id? | url? | ids?, action: keep | dismiss }: settle suggestions in bulk,
 * everything one source drafted or a chosen set. Items that would replace another are left for a side-by-side decision.
 */
export const POST = route({
  body: z.object({
    file_id: z.string().optional(),
    url: z.string().optional(),
    ids: z.array(z.string()).optional(),
    action: z.enum(['keep', 'dismiss']),
  }),
}, async ({ body, db, workspaceId }) => {
  if (!body.file_id && !body.url && !body.ids?.length) throw new RouteError(400, 'file_id, url or ids is required');
  return resolveAllFrom(db, { workspaceId, fileId: body.file_id, url: body.url, ids: body.ids, action: body.action });
});
