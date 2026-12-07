import { z } from 'zod';
import type { Db } from '@/lib/supabase/db';
import { route, RouteError } from '@/lib/route';
import { invalidateSegmentDefs } from '@/lib/gsc/segments';
import { readOrganicSettings } from '@/lib/organic/settings-read';

export const dynamic = 'force-dynamic';

/** GET: all three segment lists, plus branded suggestions seeded from brand_profiles. */
export const GET = route({}, async ({ db, workspaceId }) => readOrganicSettings(db, workspaceId));

const Rule = z.object({ op: z.unknown(), value: z.unknown() }).partial().passthrough();

const Body = z.discriminatedUnion('type', [
  z.object({ type: z.literal('branded'), op: z.enum(['create', 'delete']), term: z.string().optional(), id: z.string().optional() }),
  z.object({
    type: z.literal('cluster'), op: z.enum(['create', 'update', 'delete']), id: z.string().optional(),
    name: z.string().optional(), keywords: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal('group'), op: z.enum(['create', 'update', 'delete']), id: z.string().optional(),
    name: z.string().optional(), match: z.string().optional(), rules: z.array(Rule.nullable()).optional(),
  }),
]);
type Body = z.infer<typeof Body>;

export const POST = route({ body: Body }, async ({ body, db, workspaceId }) => {
  const res = await write(db, workspaceId, body);
  // Filtered reads and the group tables read the definitions from a cache; drop it on any change.
  await invalidateSegmentDefs(workspaceId);
  return res;
});

const TABLE = { branded: 'gsc_branded_keywords', cluster: 'gsc_topic_clusters', group: 'gsc_content_groups' } as const;

async function write(admin: Db, workspaceId: string, body: Body): Promise<{ ok: true; row?: unknown }> {
  if (body.op === 'delete') {
    await admin.from(TABLE[body.type]).delete().eq('workspace_id', workspaceId).eq('id', body.id ?? '');
    return { ok: true };
  }

  if (body.type === 'branded') {
    const term = body.term?.trim().toLowerCase();
    if (!term) throw new RouteError(400, 'term required');
    const { data, error } = await admin.from(TABLE.branded).upsert({ workspace_id: workspaceId, term }, { onConflict: 'workspace_id,term' }).select('id, term').single();
    if (error) throw error;
    return { ok: true, row: data };
  }

  if (body.type === 'cluster') {
    const name = body.name?.trim();
    const keywords = (body.keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
    if (!name) throw new RouteError(400, 'name required');
    const payload = { workspace_id: workspaceId, name, keywords, updated_at: new Date().toISOString() };
    const { data, error } = body.op === 'update' && body.id
      ? await admin.from(TABLE.cluster).update(payload).eq('workspace_id', workspaceId).eq('id', body.id).select('id, name, keywords').single()
      : await admin.from(TABLE.cluster).insert(payload).select('id, name, keywords').single();
    if (error) throw error;
    return { ok: true, row: data };
  }

  const name = body.name?.trim();
  const match = body.match === 'any' ? 'any' : 'all';
  const rules = (body.rules ?? [])
    .filter((r) => r?.op && typeof r.value === 'string' && r.value.trim())
    .map((r) => ({ op: String(r?.op), value: String(r?.value).trim() }));
  if (!name) throw new RouteError(400, 'name required');
  if (!rules.length) throw new RouteError(400, 'at least one rule required');
  const payload = { workspace_id: workspaceId, name, match, rules, updated_at: new Date().toISOString() };
  const { data, error } = body.op === 'update' && body.id
    ? await admin.from(TABLE.group).update(payload).eq('workspace_id', workspaceId).eq('id', body.id).select('id, name, match, rules').single()
    : await admin.from(TABLE.group).insert(payload).select('id, name, match, rules').single();
  if (error) throw error;
  return { ok: true, row: data };
}
