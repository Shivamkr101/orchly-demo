/**
 * Brand Brain items and groups: the one implementation behind the page, the agents and the API.
 * Everything that learns (a person, a chat, a website read, an uploaded file) adds through addItems.
 */
import type { Db } from '@/lib/supabase/db';
import type { TablesUpdate } from '@/types/database';
import { embedTexts, toPgVector } from '@/lib/ai-visibility/embeddings';
import { OpError } from '@/lib/ops/types';
import { brainChanged } from './events';
import { judgeOverlaps } from './draft';
import { BRAIN_SECTIONS, type BrainGroup, type BrainItem, type BrainKind, type BrainSection, type BrainSource, type BrainSourceRef, type BrainStatus, type StrategySteer } from './types';

const ITEM_COLS = 'id, scope, section, group_id, kind, content, status, fact_check, source, source_ref, conflicts_with, sort, steers, review_at, created_at, updated_at';
const DUPLICATE = 0.93;
const RELATED = 0.8;
const MAX_ITEMS_PER_WORKSPACE = 2000;
const tidy = (s: string) => s.replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/\s+/g, ' ').trim();

export interface DraftItem {
  content: string;
  section?: BrainSection | null;
  kind?: BrainKind;
  /** Group NAME within the section; created when new. */
  group?: string | null;
  scope?: 'workspace' | 'personal';
  fact_check?: boolean;
  steers?: StrategySteer[] | null;
  review_at?: string | null;
  source_ref?: BrainSourceRef;
  /**
   * The drafting model saw the known items and says this one replaces that item (id): it disagrees
   * with it, or is a fuller or newer version of the same thing.
   */
  replaces?: string | null;
}

export interface AddResult {
  added: BrainItem[];
  duplicates: { content: string; existing: string }[];
  /** Stored for review because they contradict something already known. */
  conflicts: { item: BrainItem; existing: string }[];
}

const meter = (db: Db, workspaceId: string) => ({ supabase: db, workspace_id: workspaceId });

export async function listBrain(
  db: Db,
  { workspaceId, userId, section }: { workspaceId: string; userId?: string | null; section?: BrainSection },
): Promise<{ items: BrainItem[]; groups: BrainGroup[] }> {
  let q = db.from('brain_items').select(ITEM_COLS).eq('workspace_id', workspaceId).is('superseded_by', null)
    .order('sort').order('created_at').order('id').limit(MAX_ITEMS_PER_WORKSPACE);
  q = userId ? q.or(`scope.eq.workspace,user_id.eq.${userId}`) : q.eq('scope', 'workspace');
  if (section) q = q.eq('section', section);
  let g = db.from('brain_groups').select('id, section, name, sort').eq('workspace_id', workspaceId).order('sort').order('created_at').order('id');
  if (section) g = g.eq('section', section);
  const [{ data: items, error }, { data: groups, error: gErr }] = await Promise.all([q, g]);
  if (error) throw new Error(error.message);
  if (gErr) throw new Error(gErr.message);
  return { items: (items ?? []) as BrainItem[], groups: (groups ?? []) as BrainGroup[] };
}

/** What the workspace knows, compact, for the drafting model to add only what is new. */
export async function knownItems(db: Db, workspaceId: string): Promise<{ id: string; section: string | null; group: string | null; content: string }[]> {
  const { items, groups } = await listBrain(db, { workspaceId });
  const names = new Map(groups.map((g) => [g.id, g.name]));
  return items.filter((i) => i.status !== 'off').map((i) => ({ id: i.id, section: i.section, group: i.group_id ? names.get(i.group_id) ?? null : null, content: i.content }));
}

async function groupIdsFor(db: Db, workspaceId: string, wanted: { section: BrainSection; name: string }[]): Promise<Map<string, string>> {
  const key = (s: string, n: string) => `${s}:${n.trim().toLowerCase()}`;
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  const { data } = await db.from('brain_groups').select('id, section, name').eq('workspace_id', workspaceId);
  for (const g of (data ?? []) as BrainGroup[]) out.set(key(g.section, g.name), g.id);
  const missing = [...new Map(wanted.filter((w) => !out.has(key(w.section, w.name))).map((w) => [key(w.section, w.name), w])).values()];
  if (missing.length) {
    const { data: made, error } = await db.from('brain_groups')
      .insert(missing.map((m) => ({ workspace_id: workspaceId, section: m.section, name: m.name.trim().slice(0, 80) })))
      .select('id, section, name');
    if (error) throw new Error(error.message);
    for (const g of (made ?? []) as BrainGroup[]) out.set(key(g.section, g.name), g.id);
  }
  return out;
}

export async function createGroup(db: Db, { workspaceId, section, name }: { workspaceId: string; section: BrainSection; name: string }): Promise<BrainGroup> {
  if (!name.trim()) throw new OpError('validation_error', 'A group needs a name.');
  const { data: last } = await db.from('brain_groups').select('sort').eq('workspace_id', workspaceId).eq('section', section).order('sort', { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await db.from('brain_groups')
    .insert({ workspace_id: workspaceId, section, name: name.trim().slice(0, 80), sort: ((last as { sort?: number } | null)?.sort ?? 0) + 1 })
    .select('id, section, name, sort').single();
  if (error) throw new OpError(error.code === '23505' ? 'conflict' : 'validation_error', error.code === '23505' ? `There is already a group called "${name.trim()}".` : error.message);
  return data as BrainGroup;
}

export async function updateGroup(db: Db, { workspaceId, id, name, sort }: { workspaceId: string; id: string; name?: string; sort?: number }): Promise<BrainGroup> {
  const patch: TablesUpdate<'brain_groups'> = {};
  if (name !== undefined) patch.name = name.trim().slice(0, 80);
  if (sort !== undefined) patch.sort = sort;
  const { data, error } = await db.from('brain_groups').update(patch).eq('workspace_id', workspaceId).eq('id', id).select('id, section, name, sort').maybeSingle();
  if (error) throw new OpError(error.code === '23505' ? 'conflict' : 'validation_error', error.code === '23505' ? 'There is already a group with that name.' : error.message);
  if (!data) throw new OpError('not_found', 'No such group.');
  brainChanged(workspaceId);
  return data as BrainGroup;
}

/** Deleting a group never deletes its items: they become ungrouped (the foreign key sets null). */
export async function deleteGroup(db: Db, { workspaceId, id }: { workspaceId: string; id: string }): Promise<void> {
  const { error } = await db.from('brain_groups').delete().eq('workspace_id', workspaceId).eq('id', id);
  if (error) throw new Error(error.message);
  brainChanged(workspaceId);
}

/**
 * Store new items. `status` defaults to active; machine-drafted material passes 'review' so a
 * person sees it before agents use it. Personal items need `userId` and have no section.
 *
 * Each statement is compared with what the workspace already knows, across every section:
 *   near-identical            skipped as a duplicate
 *   close, from a person      stored as given (typed, or said in chat): people decide for themselves
 *   close, from a machine     one model call says whether it repeats, contradicts or adds to the
 *                             existing item; a contradiction is stored for review next to it
 * so the store does not fill with three phrasings of one fact, and a website re-read never silently
 * overwrites what someone typed.
 */
export async function addItems(
  db: Db,
  opts: { workspaceId: string; userId?: string | null; items: DraftItem[]; source: BrainSource; status?: BrainStatus; sourceRef?: BrainSourceRef },
): Promise<AddResult> {
  const { workspaceId, userId, source } = opts;
  const status = opts.status ?? 'active';
  // A person said it (typed it, or told an agent in chat): stored as given, never second-guessed.
  const byPerson = source === 'you' || source === 'conversation';

  // Normalise and validate.
  const drafts = opts.items
    .map((d) => ({ ...d, content: tidy(d.content ?? ''), scope: d.scope ?? (d.section ? 'workspace' : 'personal') }))
    .filter((d) => d.content.length >= 3);
  for (const d of drafts) {
    if (d.content.length > 1000) throw new OpError('validation_error', 'Keep each item under 1,000 characters. Put long material in a file instead.');
    if (d.scope === 'workspace' && (!d.section || !BRAIN_SECTIONS.includes(d.section))) throw new OpError('validation_error', `Each item needs a section: ${BRAIN_SECTIONS.join(', ')}.`);
    if (d.scope === 'personal' && !userId) throw new OpError('validation_error', 'Personal items need a person.');
  }
  if (!drafts.length) return { added: [], duplicates: [], conflicts: [] };

  const vectors = await embedTexts(drafts.map((d) => d.content), meter(db, workspaceId));

  // Compare each with what is already known (and with the earlier items of this same batch).
  const verdicts: ('new' | 'duplicate' | 'related')[] = [];
  const nearest: ({ id: string; content: string; similarity: number } | null)[] = [];
  const seen: { v: number[]; content: string }[] = [];
  await Promise.all(drafts.map(async (d, i) => {
    const v = vectors[i];
    if (!v) { verdicts[i] = 'new'; nearest[i] = null; return; }
    const { data } = await db.rpc('brain_nearest_items', {
      p_workspace_id: workspaceId, p_embedding: toPgVector(v), p_user_id: d.scope === 'personal' ? userId ?? undefined : undefined, p_limit: 1,
    });
    const top = ((data ?? []) as { id: string; content: string; similarity: number }[])[0] ?? null;
    nearest[i] = top;
    verdicts[i] = !top ? 'new' : top.similarity >= DUPLICATE ? 'duplicate' : top.similarity >= RELATED ? 'related' : 'new';
  }));
  drafts.forEach((d, i) => {
    const v = vectors[i];
    if (!v || verdicts[i] === 'duplicate') return;
    for (const s of seen) {
      let dot = 0, na = 0, nb = 0;
      for (let k = 0; k < v.length; k++) { dot += v[k] * s.v[k]; na += v[k] * v[k]; nb += s.v[k] * s.v[k]; }
      if (dot / Math.sqrt(na * nb) >= DUPLICATE) { verdicts[i] = 'duplicate'; nearest[i] = { id: '', content: s.content, similarity: 1 }; return; }
    }
    seen.push({ v, content: d.content });
  });

  /*
   * An item the drafting model says replaces a known one. While the workspace is being filled
   * (status active) a machine-written item is simply replaced by its fuller version. Anything a
   * person wrote, and anything found on a later read, goes to review next to the item it would replace.
   */
  const conflictsWith = new Map<number, string>();
  const supersede = new Map<number, string>();
  const replacing = drafts.map((d) => d.replaces).filter(Boolean) as string[];
  if (replacing.length) {
    const { data: olds } = await db.from('brain_items').select('id, source, status, conflicts_with').eq('workspace_id', workspaceId).in('id', replacing);
    const byId = new Map(((olds ?? []) as { id: string; source: BrainSource; status: BrainStatus; conflicts_with: string | null }[]).map((o) => [o.id, o]));
    drafts.forEach((d, i) => {
      const old = d.replaces ? byId.get(d.replaces) : undefined;
      if (!old) return;
      verdicts[i] = 'new';
      if (old.status === 'review') {
        // Replacing something still waiting for a person: take its place in the queue, against the
        // same item it would have replaced, so a pending decision can never be skipped.
        supersede.set(i, old.id);
        conflictsWith.set(i, old.conflicts_with ?? old.id);
        return;
      }
      // The profile is what the team wrote about themselves: as much theirs as anything typed here.
      const byPersonOld = ['you', 'conversation', 'profile'].includes(old.source);
      if (status === 'active' && !byPersonOld) supersede.set(i, old.id);
      else conflictsWith.set(i, old.id);
    });
  }
  if (!byPerson) {
    const related = drafts.map((d, i) => ({ i, d, n: nearest[i] })).filter((x) => verdicts[x.i] === 'related' && x.n && !conflictsWith.has(x.i));
    if (related.length) {
      const judged = await judgeOverlaps(db, workspaceId, related.map((r) => ({ candidate: r.d.content, existing: r.n!.content })));
      related.forEach((r, k) => {
        if (judged[k] === 'same') verdicts[r.i] = 'duplicate';
        else if (judged[k] === 'conflict') conflictsWith.set(r.i, r.n!.id);
      });
    }
  }

  const keep = drafts.map((d, i) => ({ d, i })).filter(({ i }) => verdicts[i] !== 'duplicate');
  const duplicates = drafts.map((d, i) => ({ d, i })).filter(({ i }) => verdicts[i] === 'duplicate')
    .map(({ d, i }) => ({ content: d.content, existing: nearest[i]?.content ?? '' }));
  if (!keep.length) return { added: [], duplicates, conflicts: [] };

  const groupIds = await groupIdsFor(db, workspaceId, keep
    .filter(({ d }) => d.group?.trim() && d.section && d.scope === 'workspace')
    .map(({ d }) => ({ section: d.section as BrainSection, name: d.group as string })));

  const rows = keep.map(({ d, i }) => ({
    workspace_id: workspaceId,
    scope: d.scope,
    user_id: d.scope === 'personal' ? userId : null,
    section: d.scope === 'personal' ? null : d.section,
    group_id: d.group?.trim() && d.section ? groupIds.get(`${d.section}:${d.group.trim().toLowerCase()}`) ?? null : null,
    kind: d.kind ?? (d.section === 'voice' || d.section === 'strategy' || d.scope === 'personal' ? 'guideline' : 'fact'),
    content: d.content,
    status: conflictsWith.has(i) ? 'review' : status,
    fact_check: d.fact_check ?? !(d.kind === 'guideline' || d.section === 'voice' || d.section === 'strategy' || d.scope === 'personal'),
    source,
    source_ref: { ...(opts.sourceRef ?? {}), ...(d.source_ref ?? {}) },
    conflicts_with: conflictsWith.get(i) ?? null,
    steers: d.steers ?? null,
    review_at: d.review_at ?? null,
    embedding: vectors[i] ? toPgVector(vectors[i] as number[]) : null,
    created_by: userId ?? null,
  }));
  const { data, error } = await db.from('brain_items').insert(rows).select(ITEM_COLS);
  if (error) throw new Error(error.message);
  const added = (data ?? []) as BrainItem[];
  // Retire what the fuller versions replaced (rows come back in insert order).
  const retire = keep.map(({ i }, k) => ({ old: supersede.get(i), next: added[k]?.id })).filter((r) => r.old && r.next);
  await Promise.all(retire.map((r) => db.from('brain_items').update({ superseded_by: r.next, updated_at: new Date().toISOString() }).eq('id', r.old as string)));
  brainChanged(workspaceId);
  return {
    added: added.filter((a) => a.status !== 'review' || !a.conflicts_with),
    duplicates,
    conflicts: added.filter((a) => a.conflicts_with).map((a) => ({ item: a, existing: keep.map(({ i }) => nearest[i]).find((n) => n?.id === a.conflicts_with)?.content ?? '' })),
  };
}

export interface ItemPatch {
  content?: string;
  section?: BrainSection;
  group?: string | null;
  group_id?: string | null;
  kind?: BrainKind;
  status?: BrainStatus;
  fact_check?: boolean;
  steers?: StrategySteer[] | null;
  review_at?: string | null;
  sort?: number;
}

async function ownedItems(db: Db, workspaceId: string, userId: string | null | undefined, ids: string[]): Promise<BrainItem[]> {
  let q = db.from('brain_items').select(ITEM_COLS).eq('workspace_id', workspaceId).in('id', ids);
  q = userId ? q.or(`scope.eq.workspace,user_id.eq.${userId}`) : q.eq('scope', 'workspace');
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as BrainItem[];
}

export async function updateItem(
  db: Db,
  { workspaceId, userId, id, patch }: { workspaceId: string; userId?: string | null; id: string; patch: ItemPatch },
): Promise<BrainItem> {
  const [item] = await ownedItems(db, workspaceId, userId, [id]);
  if (!item) throw new OpError('not_found', 'That item is not in this Brand Brain.');
  const row: TablesUpdate<'brain_items'> = { updated_at: new Date().toISOString() };
  if (patch.content !== undefined) {
    const text = tidy(patch.content);
    if (text.length < 3 || text.length > 1000) throw new OpError('validation_error', 'An item is 3 to 1,000 characters.');
    row.content = text;
    const [v] = await embedTexts([text], meter(db, workspaceId));
    row.embedding = v ? toPgVector(v) : null;
  }
  const section = patch.section ?? item.section;
  if (patch.section !== undefined) {
    if (!BRAIN_SECTIONS.includes(patch.section)) throw new OpError('validation_error', `Section must be one of ${BRAIN_SECTIONS.join(', ')}.`);
    row.section = patch.section;
    if (patch.group === undefined && patch.group_id === undefined) row.group_id = null;
  }
  if (patch.group !== undefined) {
    row.group_id = patch.group && section ? (await groupIdsFor(db, workspaceId, [{ section, name: patch.group }])).get(`${section}:${patch.group.trim().toLowerCase()}`) ?? null : null;
  }
  if (patch.group_id !== undefined) row.group_id = patch.group_id;
  if (patch.kind !== undefined) row.kind = patch.kind;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.fact_check !== undefined) row.fact_check = patch.fact_check;
  if (patch.steers !== undefined) row.steers = patch.steers;
  if (patch.review_at !== undefined) row.review_at = patch.review_at;
  if (patch.sort !== undefined) row.sort = patch.sort;
  if (patch.status === 'active') row.conflicts_with = null;
  const { data, error } = await db.from('brain_items').update(row).eq('id', id).select(ITEM_COLS).single();
  if (error) throw new Error(error.message);
  brainChanged(workspaceId);
  return data as BrainItem;
}

export async function removeItems(db: Db, { workspaceId, userId, ids }: { workspaceId: string; userId?: string | null; ids: string[] }): Promise<{ removed: string[] }> {
  const items = await ownedItems(db, workspaceId, userId, ids);
  if (!items.length) throw new OpError('not_found', 'None of those are in this Brand Brain.');
  const { error } = await db.from('brain_items').delete().in('id', items.map((i) => i.id));
  if (error) throw new Error(error.message);
  brainChanged(workspaceId);
  return { removed: items.map((i) => i.content) };
}

/**
 * Settle an item waiting for review.
 *   keep        use it; when it contradicted another item, that one is retired (kept in history)
 *   keep_both   use it alongside the other
 *   dismiss     delete it
 */
export async function resolveReview(
  db: Db,
  { workspaceId, userId, id, action }: { workspaceId: string; userId?: string | null; id: string; action: 'keep' | 'keep_both' | 'dismiss' },
): Promise<{ status: string }> {
  const [item] = await ownedItems(db, workspaceId, userId, [id]);
  if (!item) throw new OpError('not_found', 'That item is not in this Brand Brain.');
  if (action === 'dismiss') {
    await db.from('brain_items').delete().eq('id', id);
  } else {
    await db.from('brain_items').update({ status: 'active', conflicts_with: null, updated_at: new Date().toISOString() }).eq('id', id);
    if (action === 'keep' && item.conflicts_with) {
      await db.from('brain_items').update({ superseded_by: id, updated_at: new Date().toISOString() }).eq('id', item.conflicts_with).eq('workspace_id', workspaceId);
    }
  }
  brainChanged(workspaceId);
  return { status: action === 'dismiss' ? 'dismissed' : 'active' };
}

/** Accept or dismiss every item waiting for review from one source (e.g. "keep all 8 from this file"). */
export async function resolveAllFrom(
  db: Db,
  { workspaceId, fileId, url, ids, action }: { workspaceId: string; fileId?: string; url?: string; ids?: string[]; action: 'keep' | 'dismiss' },
): Promise<{ count: number }> {
  let q = db.from('brain_items').select('id').eq('workspace_id', workspaceId).eq('status', 'review').is('conflicts_with', null);
  if (fileId) q = q.eq('source_ref->>file_id', fileId);
  if (url) q = q.eq('source_ref->>url', url);
  if (ids) q = q.in('id', ids.slice(0, 500));
  const { data } = await q;
  const found = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (found.length) {
    if (action === 'dismiss') await db.from('brain_items').delete().in('id', found);
    else await db.from('brain_items').update({ status: 'active', updated_at: new Date().toISOString() }).in('id', found);
  }
  brainChanged(workspaceId);
  return { count: found.length };
}

export interface BrainHit { kind: 'item' | 'passage'; id: string; section: string | null; content: string; source: string; similarity: number | null; score: number; file_name: string | null; heading: string | null }

/**
 * Items and file passages for a question, for agents that need more than the prompt holds. Hybrid:
 * meaning (vectors) and exact words (plan names, numbers, people) ranked together in the database.
 */
export async function searchBrain(db: Db, { workspaceId, userId, query, limit = 10 }: { workspaceId: string; userId?: string | null; query: string; limit?: number }): Promise<BrainHit[]> {
  const [v] = await embedTexts([query], meter(db, workspaceId));
  if (!v) throw new OpError('validation_error', 'Search is unavailable right now. Try get_brand_brain for a section instead.');
  const { data, error } = await db.rpc('search_brand_brain', { p_workspace_id: workspaceId, p_embedding: toPgVector(v), p_query: query, p_user_id: userId ?? undefined, p_limit: limit });
  if (error) throw new Error(error.message);
  return (data ?? []) as BrainHit[];
}
