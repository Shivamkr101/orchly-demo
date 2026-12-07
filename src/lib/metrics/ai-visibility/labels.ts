import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { type Row } from '@/lib/insight';
import { type VisibilityMetric } from './catalog';

/** Make rows readable to a model: clipped text, names instead of UUIDs, grouped counts. */

/** A model does not need 4KB of answer text to judge a mention; it needs enough to see the framing. */
export const clip = (v: unknown, n = 280): unknown =>
  typeof v === 'string' && v.length > n ? `${v.slice(0, n)}...` : v;

/** UUID columns are noise to a model. Swap them for the names the user would recognise. */
export async function resolveLabels(
  workspaceId: string,
  field: 'prompt_id' | 'topic_id' | 'brand_id',
  ids: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 500);
  if (!unique.length) return map;
  const db = getSupabaseAdmin();

  // One query per table, each aliasing its name column to `label`, so every branch is typed.
  const { data } = field === 'prompt_id'
    ? await db.from('ai_prompts').select('id, label:prompt_text').eq('workspace_id', workspaceId).in('id', unique)
    : field === 'topic_id'
      ? await db.from('ai_topics').select('id, label:name').eq('workspace_id', workspaceId).in('id', unique)
      : await db.from('workspace_brands').select('id, label:canonical_name').eq('workspace_id', workspaceId).in('id', unique);
  for (const r of data ?? []) map.set(String(r.id), String(r.label ?? ''));
  return map;
}

/** Attach the human label next to the id, rather than replacing it: act tools still need the id. */
export async function withLabels(workspaceId: string, spec: VisibilityMetric, rows: Row[]): Promise<Row[]> {
  if (!spec.label || !rows.length) return rows;
  const { field, as } = spec.label;
  const map = await resolveLabels(workspaceId, field, rows.map((r) => String(r[field] ?? '')));
  if (!map.size) return rows;
  // Clipped: a prompt is a paragraph, and fifty of them in full would eat the whole tool-output
  // budget for a column the model only needs in order to say WHICH prompt moved.
  return rows.map((r) => ({ [as]: clip(map.get(String(r[field] ?? '')) ?? null, 160), ...r }));
}

/**
 * Roll a bounded slice of raw rows up by one column, so the model gets the distribution as well as
 * the sample. Used for `citations` and `mentions`, which are raw event lists with no aggregate pipe.
 */
export function groupCount(rows: Row[], field: string, limit = 15): Row[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = String(r[field] ?? '').trim();
    if (!k) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([value, count]) => ({ [field]: value, count }));
}
