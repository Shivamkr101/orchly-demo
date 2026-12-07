import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { envelope } from '@/lib/perception/api';
import { createGroup, syncTermMap } from '@/lib/perception/grouping';
import { embedTexts } from '@/lib/ai-visibility/embeddings';
import { bumpPerceptionVersion } from '@/lib/perception/queries';

/** Attributes or objections with their terms, for Manage attributes / objections. */
export const GET = route({ cache: true }, async ({ req, db, workspaceId }) => {
  const kind = req.nextUrl.searchParams.get('kind') === 'objection' ? 'objection' : 'attribute';
  const [{ data: groups }, { data: terms }] = await Promise.all([
    db.from('perception_groups').select('id, label, origin, hidden, label_locked').eq('workspace_id', workspaceId).eq('kind', kind).order('label'),
    db.from('perception_terms').select('id, text, group_id, occurrences, pinned').eq('workspace_id', workspaceId).eq('kind', kind).order('occurrences', { ascending: false }).limit(5000),
  ]);
  return envelope({ groups: groups ?? [], terms: terms ?? [] });
});

/**
 * Add a quality the workspace wants to be known for: a target attribute plus the "best for" prompt
 * that measures who AI names first for it.
 */
export const POST = route({
  body: z.object({ label: z.unknown(), question: z.unknown() }),
}, async ({ body, db, workspaceId, userId }) => {
  const label = String(body.label ?? '').trim().replace(/\s+/g, ' ');
  if (label.length < 2 || label.length > 60) throw new RouteError(400, 'Give the attribute a short name (2 to 60 characters).');
  const limited = await limitSpend('embed', { userId, workspaceId });
  if (limited) return limited;
  const [vec] = await embedTexts([label], { supabase: db, workspace_id: workspaceId, request_metadata: { purpose: 'perception-targets' } });
  const groupId = await createGroup(db, workspaceId, 'attribute', label[0].toUpperCase() + label.slice(1), vec ?? null, 'target');
  if (!groupId) throw new RouteError(400, 'Could not create the attribute');
  await db.from('perception_groups').update({ origin: 'target', hidden: false, label_locked: true }).eq('id', groupId).eq('workspace_id', workspaceId);
  const { data: s } = await db.from('perception_settings').select('category').eq('workspace_id', workspaceId).maybeSingle();
  const category = s?.category || 'product';
  const question = String(body.question ?? '').trim() || `What is the best ${category} for ${label.toLowerCase()}?`;
  await db.from('perception_prompts').insert({ workspace_id: workspaceId, type: 'best_for', text: question, group_id: groupId, origin: 'user' });
  await syncTermMap(db, workspaceId, { groupIds: [groupId] });
  await bumpPerceptionVersion(workspaceId);
  return envelope({ id: groupId });
});
