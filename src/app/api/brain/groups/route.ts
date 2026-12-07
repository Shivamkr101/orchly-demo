import { z } from 'zod';
import { route } from '@/lib/route';
import { createGroup } from '@/lib/brain/items';
import { BRAIN_SECTIONS } from '@/lib/brain/types';

/** POST /api/brain/groups { workspace_id, section, name } */
export const POST = route({
  body: z.object({ section: z.enum(BRAIN_SECTIONS), name: z.string().nullish().transform((v) => v ?? '') }),
}, async ({ body, db, workspaceId }) => ({ group: await createGroup(db, { workspaceId, ...body }) }));
