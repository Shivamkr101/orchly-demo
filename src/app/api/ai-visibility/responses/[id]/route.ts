import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { loadExecutionRow, readResponseDetail } from '@/lib/ai-visibility/response-detail';

/**
 * GET /api/ai-visibility/responses/[id]: one answer in full, for the Responses drawer. The reading
 * itself is lib/ai-visibility/response-detail, shared with GET /v1/responses/{id}. An execution in
 * another workspace answers exactly like a missing one.
 */
export const GET = route({
  row: { table: 'ai_prompt_executions' }, params: z.object({ id: z.string() }), cache: true,
}, async ({ params: { id }, db, workspaceId, time }) => {
  const row = await time('row', loadExecutionRow(db, id));
  const detail = row && (await time('detail', readResponseDetail(db, workspaceId, id, row)));
  if (!detail) throw new RouteError(404, 'Execution not found');
  return detail;
});
