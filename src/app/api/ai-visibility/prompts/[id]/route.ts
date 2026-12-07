import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { updatePrompts, deletePrompts } from '@/lib/tracking';
import { runAfter } from '@/lib/cache/redis-cache';
import { bumpVisibilityVersion } from '@/lib/ai-visibility/data-version';

/*
 * One prompt, by id; its workspace is the prompt's. The edit itself is lib/tracking's, the same
 * function the public API and the agents call. Cached views carry prompt texts and topic
 * assignments (rankings by prompt, filtered metrics), so every change bumps the data version.
 */
const row = { table: 'ai_prompts' } as const;
const params = z.object({ id: z.string() });

/** PUT /api/ai-visibility/prompts/[id]: update a prompt. */
export const PUT = route({
  row, params,
  body: z.object({
    prompt_text: z.string().optional(),
    priority: z.coerce.number().optional().catch(undefined),
    enabled: z.boolean().optional(),
    frequency: z.string().optional().catch(undefined),
    // No topic means "leave it": a prompt always belongs to one.
    topic_id: z.string().nullish().transform((v) => v || undefined),
  }),
}, async ({ params: { id }, body, db, workspaceId }) => {
  const { prompts, notFound } = await updatePrompts(db, {
    workspaceId,
    ids: [id],
    patch: { promptText: body.prompt_text, priority: body.priority, enabled: body.enabled, frequency: body.frequency, topic: body.topic_id },
  });
  if (notFound.length) throw new RouteError(404, 'Prompt not found');
  runAfter(bumpVisibilityVersion(workspaceId));
  return { prompt: prompts[0] };
});

/** DELETE /api/ai-visibility/prompts/[id]: delete a prompt. */
export const DELETE = route({ row, params }, async ({ params: { id }, db, workspaceId }) => {
  const { notFound } = await deletePrompts(db, { workspaceId, ids: [id] });
  if (notFound.length) throw new RouteError(404, 'Prompt not found');
  runAfter(bumpVisibilityVersion(workspaceId));
});
