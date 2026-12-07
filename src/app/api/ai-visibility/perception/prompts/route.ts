import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { promptStats, bumpPerceptionVersion, trackedBrands } from '@/lib/perception/queries';
import { PERCEPTION_PROMPT_TYPES, type PerceptionPromptType } from '@/lib/perception/types';
import { utcDay } from '@/lib/dates/utc';

/** The workspace's perception prompts with last-run stats. */
export const GET = route({ cache: true }, async ({ db, workspaceId }) => {
  const since = utcDay(Date.now() - 35 * 86400_000);
  const [{ data: prompts }, stats, brands, { data: groups }, { data: settings }] = await Promise.all([
    db.from('perception_prompts').select('*').eq('workspace_id', workspaceId).order('created_at'),
    promptStats(workspaceId, since),
    trackedBrands(db, workspaceId),
    db.from('perception_groups').select('id, label').eq('workspace_id', workspaceId).eq('origin', 'target'),
    db.from('perception_settings').select('*').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  const brandName = new Map(brands.map((b) => [b.id, b.name]));
  const groupLabel = new Map((groups ?? []).map((g) => [g.id, g.label]));
  return envelope({
    settings,
    brands,
    prompts: (prompts ?? []).map((p) => ({
      ...p,
      subject_name: p.subject_brand_id ? brandName.get(p.subject_brand_id) ?? null : null,
      rival_name: p.rival_brand_id ? brandName.get(p.rival_brand_id) ?? null : null,
      group_label: p.group_id ? groupLabel.get(p.group_id) ?? null : null,
      stats: stats.get(p.id) ?? null,
    })),
  });
});

const optionalId = z.string().nullish().catch(undefined);

/** Add a prompt by hand. best_for needs an attribute label (created as a target attribute). */
export const POST = route({
  body: z.object({
    type: z.unknown(), text: z.unknown(), attribute: z.unknown(),
    subject_brand_id: optionalId, rival_brand_id: optionalId, fact_id: optionalId,
  }),
}, async ({ body, db, workspaceId }) => {
  const type = body.type as PerceptionPromptType;
  const text = String(body.text ?? '').trim();
  if (!PERCEPTION_PROMPT_TYPES.includes(type)) throw new RouteError(400, 'type is not valid');
  if (text.length < 8 || text.length > 500) throw new RouteError(400, 'A prompt is 8 to 500 characters.');
  const brands = await trackedBrands(db, workspaceId);
  const own = brands.find((b) => b.isOwn);
  const subject = body.subject_brand_id && brands.some((b) => b.id === body.subject_brand_id) ? body.subject_brand_id : own?.id ?? null;
  const rival = body.rival_brand_id && brands.some((b) => b.id === body.rival_brand_id) ? body.rival_brand_id : null;
  if (type === 'head_to_head' && (!subject || !rival)) throw new RouteError(400, 'A head-to-head prompt needs two brands.');
  let groupId: string | null = null;
  if (type === 'best_for') {
    const { createGroup } = await import('@/lib/perception/grouping');
    const label = String(body.attribute ?? '').trim();
    if (!label) throw new RouteError(400, 'A best-for prompt needs the quality it measures.');
    groupId = await createGroup(db, workspaceId, 'attribute', label, null, 'target');
    if (groupId) await db.from('perception_groups').update({ origin: 'target' }).eq('id', groupId).eq('workspace_id', workspaceId);
  }
  const { data, error } = await db.from('perception_prompts').insert({
    workspace_id: workspaceId, type, text, origin: 'user',
    subject_brand_id: type === 'best_for' ? null : subject,
    rival_brand_id: type === 'head_to_head' ? rival : null,
    group_id: groupId,
    fact_id: type === 'fact' && body.fact_id ? body.fact_id : null,
  }).select('*').single();
  if (error) {
    if (error.code === '23505') throw new RouteError(409, 'That prompt is already in the set.');
    if (error.message.includes('perception_prompt_limit')) throw new RouteError(409, 'A workspace can have at most 60 perception prompts.');
    throw new Error(error.message);
  }
  await bumpPerceptionVersion(workspaceId);
  return envelope(data);
});
