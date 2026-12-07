import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { syncTermMap } from '@/lib/perception/grouping';
import { bumpPerceptionVersion } from '@/lib/perception/queries';

/** Move terms to another group (or unassign them with group_id null). Moved terms are pinned. */
export const POST = route({
  body: z.object({ term_ids: z.unknown(), group_id: z.unknown() }),
}, async ({ body, db, workspaceId }) => {
  const termIds = (Array.isArray(body.term_ids) ? body.term_ids : []).filter((x: unknown): x is string => typeof x === 'string').slice(0, 500);
  const groupId = body.group_id ? String(body.group_id) : null;
  if (!termIds.length) throw new RouteError(400, 'term_ids is required');
  if (groupId) {
    const { data: g } = await db.from('perception_groups').select('id').eq('id', groupId).eq('workspace_id', workspaceId).maybeSingle();
    if (!g) throw new RouteError(404, 'Group not found');
  }
  const { data: moved, error } = await db.from('perception_terms').update({ group_id: groupId, pinned: true })
    .eq('workspace_id', workspaceId).in('id', termIds).select('term_key');
  if (error) throw new Error(error.message);
  await syncTermMap(db, workspaceId, { termKeys: (moved ?? []).map((t) => t.term_key) });
  await bumpPerceptionVersion(workspaceId);
  return envelope({ moved: (moved ?? []).length });
});
