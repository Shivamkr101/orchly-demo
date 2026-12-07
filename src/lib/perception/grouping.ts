import { embedTexts, toPgVector } from '@/lib/ai-visibility/embeddings';
import { ingest } from '@/lib/analytics/write';
import { termKey, termLabel } from './normalize';
import type { GroupKind, MinedStatement } from './types';
import type { Db } from '@/lib/supabase/db';

/**
 * Terms -> groups. Incremental, never a re-cluster.
 *
 * Rebuilding every group from scratch each night lets single-linkage chaining make one group swallow
 * dozens of attributes, lets labels drift, and hides anything new until the next rebuild. Instead a
 * new term joins the group of its nearest existing term (or the nearest group
 * label) when it is close enough, and otherwise starts its own group. Existing assignments are never
 * revisited, and anything a user touched (a rename, a move) is left alone for good.
 *
 * Postgres (perception_terms / perception_groups) is the source of truth; perception_term_map in
 * Tinybird mirrors it so read pipes can group statements without a second lookup.
 */

/**
 * text-embedding-3-small cosine on 1-4 word phrases, measured: real synonyms score
 * 0.60-0.73 ("ease of use" / "ease of setup" 0.73, "high price" / "high price for small teams" 0.60),
 * unrelated concerns 0.23-0.46. 0.62 sits in that gap. The extractor also reuses existing labels
 * verbatim (see extract.ts), which settles most cases before this fallback is needed.
 */
const TERM_JOIN = 0.62;
const GROUP_JOIN = 0.62;

interface TermRow { id: string; kind: GroupKind; term_key: string; group_id: string | null; occurrences: number }

export async function assignTerms(
  db: Db,
  workspaceId: string,
  statements: MinedStatement[],
): Promise<void> {
  const byKey = new Map<string, { kind: GroupKind; key: string; text: string; count: number }>();
  for (const s of statements) {
    if (s.kind === 'claim') continue;
    const key = termKey(s.term);
    if (!key) continue;
    const k = `${s.kind}|${key}`;
    const cur = byKey.get(k);
    if (cur) cur.count++;
    else byKey.set(k, { kind: s.kind, key, text: s.term.trim(), count: 1 });
  }
  if (!byKey.size) return;

  const items = Array.from(byKey.values());
  const { data: existing } = await db
    .from('perception_terms')
    .select('id, kind, term_key, group_id, occurrences')
    .eq('workspace_id', workspaceId)
    .in('term_key', items.map((i) => i.key));
  const known = new Map<string, TermRow>();
  for (const t of (existing ?? []) as TermRow[]) known.set(`${t.kind}|${t.term_key}`, t);

  const now = new Date().toISOString();
  await Promise.all(items.filter((i) => known.has(`${i.kind}|${i.key}`)).map((i) => {
    const t = known.get(`${i.kind}|${i.key}`)!;
    return db.from('perception_terms').update({ occurrences: t.occurrences + i.count, last_seen_at: now }).eq('id', t.id);
  }));

  const fresh = items.filter((i) => !known.has(`${i.kind}|${i.key}`));
  if (!fresh.length) return;

  // A term that IS a group's label (a tracked quality, or a label the extractor reused) joins it.
  const { data: groupRows } = await db.from('perception_groups').select('id, kind, label').eq('workspace_id', workspaceId);
  const byLabel = new Map(((groupRows ?? []) as { id: string; kind: string; label: string }[]).map((g) => [`${g.kind}|${termKey(g.label)}`, g.id]));

  const vectors = await embedTexts(fresh.map((f) => f.text), { supabase: db, workspace_id: workspaceId, request_metadata: { purpose: 'perception-terms' } });
  const touchedGroups = new Set<string>();

  // Sequential on purpose: a group created for the first new term must be visible to the next.
  for (let i = 0; i < fresh.length; i++) {
    const f = fresh[i];
    const vec = vectors[i];
    let groupId: string | null = byLabel.get(`${f.kind}|${f.key}`) ?? null;

    if (!groupId && vec) {
      const [{ data: nearTerms }, { data: nearGroups }] = await Promise.all([
        db.rpc('perception_nearest_terms', { p_workspace_id: workspaceId, p_kind: f.kind, p_embedding: toPgVector(vec), p_limit: 1 }),
        db.rpc('perception_nearest_groups', { p_workspace_id: workspaceId, p_kind: f.kind, p_embedding: toPgVector(vec), p_limit: 1 }),
      ]);
      const t = (nearTerms ?? [])[0] as { group_id: string; similarity: number } | undefined;
      const g = (nearGroups ?? [])[0] as { group_id: string; similarity: number } | undefined;
      if (t && t.similarity >= TERM_JOIN) groupId = t.group_id;
      else if (g && g.similarity >= GROUP_JOIN) groupId = g.group_id;
    }

    if (!groupId) {
      groupId = await createGroup(db, workspaceId, f.kind, termLabel(f.text), vec);
      if (groupId) byLabel.set(`${f.kind}|${f.key}`, groupId);
    }
    if (!groupId) continue;
    touchedGroups.add(groupId);

    const { error } = await db.from('perception_terms').insert({
      workspace_id: workspaceId,
      kind: f.kind,
      term_key: f.key,
      text: f.text.slice(0, 120),
      group_id: groupId,
      embedding: vec ? toPgVector(vec) : null,
      occurrences: f.count,
      first_seen_at: now,
      last_seen_at: now,
    });
    // A concurrent answer of the same workspace inserted it first: theirs stands.
    if (error && !String(error.code).startsWith('23')) throw new Error(`perception term insert: ${error.message}`);
  }

  await syncTermMap(db, workspaceId, { termKeys: fresh.map((f) => f.key) });
}

/** Create a found group, or return the existing one with the same label. */
export async function createGroup(
  db: Db,
  workspaceId: string,
  kind: GroupKind,
  label: string,
  vec: number[] | null,
  origin: 'found' | 'target' = 'found',
): Promise<string | null> {
  const clean = label.trim().slice(0, 80);
  if (!clean) return null;
  const { data, error } = await db
    .from('perception_groups')
    .insert({ workspace_id: workspaceId, kind, label: clean, origin, embedding: vec ? toPgVector(vec) : null })
    .select('id')
    .single();
  if (data) return (data as { id: string }).id;
  if (error && String(error.code) === '23505') {
    const { data: same } = await db.from('perception_groups').select('id').eq('workspace_id', workspaceId).eq('kind', kind).ilike('label', clean).maybeSingle();
    return (same as { id: string } | null)?.id ?? null;
  }
  throw new Error(`perception group insert: ${error?.message}`);
}

/**
 * Mirror term -> group assignments into Tinybird. Scope by term keys, by groups, or (neither) the
 * whole workspace. A newer version replaces the old row, so this is safe to call as often as needed.
 */
interface TermMapRow {
  kind: string;
  term_key: string;
  group_id: string | null;
  perception_groups: { label: string; origin: string; hidden: boolean } | null;
}

export async function syncTermMap(
  db: Db,
  workspaceId: string,
  scope: { termKeys?: string[]; groupIds?: string[] } = {},
): Promise<number> {
  let q = db
    .from('perception_terms')
    .select('kind, term_key, group_id, perception_groups(label, origin, hidden)')
    .eq('workspace_id', workspaceId);
  if (scope.termKeys?.length) q = q.in('term_key', scope.termKeys);
  if (scope.groupIds?.length) q = q.in('group_id', scope.groupIds);

  const rows: TermMapRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`perception term map read: ${error.message}`);
    // A many-to-one embed: one group per term, though the inferred type says a list.
    rows.push(...(data ?? []).map((r) => ({ ...r, perception_groups: Array.isArray(r.perception_groups) ? r.perception_groups[0] ?? null : r.perception_groups })));
    if (!data || data.length < 1000) break;
  }
  const version = Date.now();
  await ingest('perception_term_map', rows.map((r) => ({
    workspace_id: workspaceId,
    kind: r.kind,
    term_key: r.term_key,
    group_id: r.group_id ?? '',
    group_label: r.perception_groups?.label ?? '',
    group_origin: r.perception_groups?.origin ?? 'found',
    hidden: r.perception_groups?.hidden ? 1 : 0,
    version,
  })));
  return rows.length;
}
