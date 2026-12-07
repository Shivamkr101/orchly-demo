/**
 * API Route: prompt tags for a workspace.
 *   GET  ?workspace_id=           every tag with its prompt count
 *   POST { workspace_id, name, color? }  create a tag (409 if the name is taken)
 */

import { z } from 'zod';
import { route } from '@/lib/route';
import { createTag, listTags } from '@/lib/ai-visibility/prompt-tag-store';

export const GET = route({}, async ({ db, workspaceId }) => ({ tags: await listTags(db, workspaceId) }));

// createTag checks the name and colour.
export const POST = route({ body: z.record(z.unknown()), status: 201 }, async ({ body, db, workspaceId }) =>
  ({ tag: await createTag(db, workspaceId, body) }));
