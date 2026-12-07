import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { syncTermMap } from '@/lib/perception/grouping';
import { bumpPerceptionVersion } from '@/lib/perception/queries';

/** Merge groups into one: every term (and best-for prompt) moves to the target, the rest are deleted. */
export const POST = route({
  body: z.object({ target_id: z.unknown(), source_ids: z.unknown() }),
}, async ({ body, db, workspaceId }) => {
  const targetId = String(body.target_id ?? '');
  const sourceIds = (Array.isArray(body.source_ids) ? body.source_ids : [])
    .filter((x: unknown): x is string => typeof x === 'string' && x !== targetId);
  if (!targetId || !sourceIds.length) throw new RouteError(400, 'target_id and source_ids are required');
  const { data: groups } = await db.from('perception_groups').select('id, kind').eq('workspace_id', workspaceId).in('id', [targetId, ...sourceIds]);
  const kinds = new Set((groups ?? []).map((g) => g.kind));
  if ((groups ?? []).length !== sourceIds.length + 1 || kinds.size !== 1) throw new RouteError(400, 'Groups not found, or of different kinds');
  await db.from('perception_terms').update({ group_id: targetId, pinned: true }).eq('workspace_id', workspaceId).in('group_id', sourceIds);
  await db.from('perception_prompts').update({ group_id: targetId }).eq('workspace_id', workspaceId).in('group_id', sourceIds);
  await db.from('perception_groups').delete().eq('workspace_id', workspaceId).in('id', sourceIds);
  await syncTermMap(db, workspaceId, { groupIds: [targetId] });
  await bumpPerceptionVersion(workspaceId);
  return envelope({ merged: sourceIds.length, into: targetId });
});
