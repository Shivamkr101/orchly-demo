import { z } from 'zod';
import { route } from '@/lib/route';
import { removeFiles } from '@/lib/brain/files';

/** DELETE /api/brain/files/[id]: the file, its passages, and its drafted facts still waiting for review. */
export const DELETE = route({
  row: { table: 'brain_files' }, params: z.object({ id: z.string() }),
}, async ({ params: { id }, db, workspaceId }) => removeFiles(db, { workspaceId, ids: [id] }));
