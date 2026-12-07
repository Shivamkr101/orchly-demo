// API: update or delete one topic. The rules are lib/tracking's, shared with the public API and the agent.
import { z } from 'zod';
import { route } from '@/lib/route';
import { updateTopic, deleteTopics } from '@/lib/tracking';

const row = { table: 'ai_topics' } as const;
const params = z.object({ id: z.string() });

/** PUT /api/ai-visibility/topics/[id]: rename, describe, pause or resume a topic. */
export const PUT = route({
  row, params,
  body: z.object({ name: z.string().optional(), description: z.string().nullish(), enabled: z.boolean().optional() }),
}, async ({ params: { id }, body, db, workspaceId }) => ({
  topic: await updateTopic(db, { workspaceId, topic: id, ...body }),
}));

/** DELETE /api/ai-visibility/topics/[id]: delete a topic and its prompts. */
export const DELETE = route({ row, params }, async ({ params: { id }, db, workspaceId }) => {
  const { prompts } = await deleteTopics(db, { workspaceId, topics: [id] });
  return { prompts_deleted: prompts };
});
