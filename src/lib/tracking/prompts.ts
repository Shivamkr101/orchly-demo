/**
 * Prompts and topics: the rules for adding what AI Visibility tracks, in one place. Every door that
 * adds a prompt (Prompts page, public API and MCP, agent operations, bulk imports) calls this, so no
 * door can skip a rule. Takes any Supabase client: an RLS client is scoped by the caller's membership,
 * and agent tools pass the admin client after resolving the workspace themselves.
 */
import { allowedPlatforms } from '@/lib/entitlements/platforms';
import { entitledPlatforms } from '@/lib/entitlements/server';
import { OpError } from '@/lib/ops/types';
import { pgKeyset } from '@/lib/ops/paging';
import { applyPromptFilter, type PromptFilter } from '@/lib/ai-visibility/prompt-tags';
import { inngest } from '@/inngest/client';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';
import { log } from '@/lib/log';
import type { Tables, TablesUpdate } from '@/types/database';
import type { Db } from '@/lib/supabase/db';

/** The tracking services' error: an operation error (lib/ops), so every door maps it the same way. */
export class TrackingError extends OpError {
  constructor(code: 'validation_error' | 'not_found' | 'limit_reached' | 'conflict', message: string) {
    super(code, message);
    this.name = 'TrackingError';
  }
}

export interface Topic { id: string; name: string }

export async function createTopic(
  db: Db,
  { workspaceId, name, description, enabled = true }: { workspaceId: string; name: string; description?: string | null; enabled?: boolean },
): Promise<Topic & { description?: string | null; enabled?: boolean }> {
  const clean = String(name ?? '').trim();
  if (!clean) throw new TrackingError('validation_error', 'A topic needs a name.');
  const { data, error } = await db
    .from('ai_topics')
    .insert({ workspace_id: workspaceId, name: clean, enabled, ...(description !== undefined ? { description } : {}) })
    .select('id, name, description, enabled')
    .single();
  if (error) throw new Error(error.message);
  await invalidateWorkspaceContext(workspaceId); // topics are part of the cached workspace context
  return data as Topic & { description?: string | null; enabled?: boolean };
}

/**
 * A topic by id or by name, the way a person refers to it.
 *
 * Exact name (any case) first. Then, unless creating, a name that CONTAINS what was said, when only
 * one does: "the Claude topic" means "Claude Tracking". Several matches are a conflict that names
 * them, and none is a not-found that lists the topics there are, so the agent asks or corrects
 * itself instead of failing. With `createIfMissing`, an unknown name is created (never a partial
 * match: creating is what the person asked for).
 */
export async function resolveTopic(
  db: Db,
  { workspaceId, topic, createIfMissing = false }: { workspaceId: string; topic: string; createIfMissing?: boolean },
): Promise<Topic> {
  const ref = String(topic ?? '').trim();
  if (!ref) throw new TrackingError('validation_error', 'A topic is required.');
  if (/^[0-9a-f-]{36}$/i.test(ref)) {
    const { data } = await db.from('ai_topics').select('id, name').eq('workspace_id', workspaceId).eq('id', ref).maybeSingle();
    if (data) return data as Topic;
    throw new TrackingError('not_found', 'Topic not found in this workspace.');
  }
  const { data: all } = await db.from('ai_topics').select('id, name').eq('workspace_id', workspaceId);
  const topics = (all ?? []) as Topic[];
  const lower = ref.toLowerCase();
  const exact = topics.find((t) => t.name.trim().toLowerCase() === lower);
  if (exact) return exact;
  if (createIfMissing) return createTopic(db, { workspaceId, name: ref });
  const partial = topics.filter((t) => t.name.toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new TrackingError('conflict', `"${ref}" matches ${partial.length} topics: ${partial.map((t) => t.name).join(', ')}. Say which one.`);
  }
  throw new TrackingError('not_found', `No topic called "${ref}". Topics here: ${topics.map((t) => t.name).join(', ') || 'none yet'}.`);
}

export interface PromptInput {
  /** Topic id or name. */
  topic: string;
  promptText: string;
  country?: string;
  priority?: number;
  enabled?: boolean;
  /** Requested platforms; narrowed to the plan's entitlement, never widened. */
  targetModels?: string[] | null;
}

/** `prompt_limit` and `remaining_prompts` are null when the install has no prompt limit. */
export interface PromptLimit { can_create: boolean; current_count: number; prompt_limit: number | null; plan_name: string; remaining_prompts: number | null }

export async function promptLimit(db: Db, workspaceId: string): Promise<PromptLimit | null> {
  const { data } = await db.rpc('can_create_ai_visibility_prompt', { p_workspace_id: workspaceId });
  return ((data as PromptLimit[] | null)?.[0]) ?? null;
}

/** A limit error from the database's locked write, in words: "12/15 across your workspaces ...". */
async function limitReached(db: Db, workspaceId: string, detail: string): Promise<TrackingError> {
  const limit = await promptLimit(db, workspaceId).catch(() => null);
  return new TrackingError(
    'limit_reached',
    limit
      ? `Prompt limit reached: ${limit.current_count}/${limit.prompt_limit} across your workspaces on the ${limit.plan_name} plan (${detail}). Pause a prompt, or add more prompts in Settings > Plan & usage.`
      : `Prompt limit reached (${detail}). Pause a prompt, or add more prompts in Settings > Plan & usage.`,
  );
}

const isLimitError = (e: { message?: string } | null | undefined) => !!e?.message?.startsWith('limit_reached:');

/**
 * Add prompts. One call for one or many, so the limit is checked against the whole batch and the
 * entitlement is resolved once. Returns the created rows in input order.
 *
 * The rules:
 *   - the plan's prompt limit is checked server-side (can_create_ai_visibility_prompt), for the
 *     whole batch, before anything is written
 *   - platforms are narrowed to the plan's entitlement (entitledPlatforms via
 *     allowedPlatforms); a request for none means the default set, never "all"
 *   - a topic can be named instead of identified; an unknown name creates the topic
 *   - defaults: priority 5, enabled, country US
 */
export async function addPrompts(
  db: Db,
  { workspaceId, items, createTopics = false }: { workspaceId: string; items: PromptInput[]; createTopics?: boolean },
): Promise<{ prompts: Tables<'ai_prompts'>[]; topics: Topic[] }> {
  const clean = items
    .map((p) => ({ ...p, promptText: String(p.promptText ?? '').trim(), topic: String(p.topic ?? '').trim() }))
    .filter((p) => p.promptText && p.topic);
  if (!clean.length) throw new TrackingError('validation_error', 'Each prompt needs prompt_text and a topic.');

  const limit = await promptLimit(db, workspaceId);
  if (limit && (!limit.can_create || (limit.remaining_prompts != null && limit.remaining_prompts < clean.length))) {
    throw new TrackingError(
      'limit_reached',
      `Prompt limit reached: ${limit.current_count}/${limit.prompt_limit} across your workspaces on the ${limit.plan_name} plan` +
        (clean.length > 1 ? ` (${clean.length} requested, ${Math.max(0, limit.remaining_prompts ?? 0)} left)` : '') +
        '. Disable a prompt or upgrade to add more.',
    );
  }

  const topicsByRef = new Map<string, Topic>();
  for (const p of clean) {
    if (topicsByRef.has(p.topic)) continue;
    topicsByRef.set(p.topic, await resolveTopic(db, { workspaceId, topic: p.topic, createIfMissing: createTopics }));
  }

  const entitled = await entitledPlatforms(db, workspaceId);
  const rows = clean.map((p) => ({
    topic_id: topicsByRef.get(p.topic)!.id,
    prompt_text: p.promptText,
    priority: p.priority ?? 5,
    enabled: p.enabled ?? true,
    country: (p.country || 'US').toUpperCase(),
    target_models: allowedPlatforms(p.targetModels ?? null, entitled),
  }));
  // Checked and inserted in one transaction under a per-organization lock, so two adds landing at
  // once cannot both use the last of the plan's room. The check above just fails fast with a message.
  const { data, error } = await db.rpc('insert_prompts_within_limit', { p_workspace_id: workspaceId, p_rows: rows });
  if (isLimitError(error)) throw await limitReached(db, workspaceId, error!.message.slice('limit_reached:'.length));
  if (error) throw new Error(error.message);
  // Branding is set by the database on insert; intent needs a model, so ask for it now. The hourly
  // sweep labels them anyway if this event is lost, so a failed send never fails the add.
  await inngest.send({ name: 'ai-visibility/prompts.added', data: { workspaceId } }).catch((e) =>
    void log.error('intent labelling not queued', e),
  );
  return { prompts: data ?? [], topics: [...topicsByRef.values()] };
}

export async function addPrompt(db: Db, args: { workspaceId: string; createTopic?: boolean } & PromptInput) {
  const { workspaceId, createTopic: create, ...item } = args;
  const { prompts, topics } = await addPrompts(db, { workspaceId, items: [item], createTopics: create });
  return { prompt: prompts[0], topic: topics[0] };
}

export interface PromptPatch {
  promptText?: string;
  /** Topic id or name, in this workspace. A name that does not exist is created only with createTopic. */
  topic?: string;
  country?: string;
  priority?: number;
  enabled?: boolean;
  frequency?: string;
  /** Narrowed to the plan's entitlement, never widened. */
  targetModels?: string[] | null;
}

/**
 * Edit one or many prompts with the same patch. Every door that edits a prompt calls this.
 *
 * Rules that the doors had each done their own way, or not at all:
 *   - only prompts in THIS workspace are touched (ids from elsewhere are reported as not found)
 *   - a new topic must belong to this workspace; the public API accepted any topic_id
 *   - `target_models` is narrowed to the plan, as it is on create; the public API stored it verbatim
 *   - the plan's prompt limit counts every prompt, enabled or not, so enabling cannot exceed it
 */
export async function updatePrompts(
  db: Db,
  { workspaceId, ids, patch, createTopic: create = false }: { workspaceId: string; ids: string[]; patch: PromptPatch; createTopic?: boolean },
): Promise<{ prompts: Record<string, unknown>[]; notFound: string[] }> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) throw new TrackingError('validation_error', 'Which prompts? Pass at least one id.');

  const row: TablesUpdate<'ai_prompts'> = {};
  if (patch.promptText !== undefined) {
    const text = String(patch.promptText).trim();
    if (!text) throw new TrackingError('validation_error', 'Prompt text cannot be empty.');
    if (unique.length > 1) throw new TrackingError('validation_error', 'Prompt text can only be changed on one prompt at a time.');
    row.prompt_text = text;
  }
  if (patch.topic !== undefined) row.topic_id = (await resolveTopic(db, { workspaceId, topic: patch.topic, createIfMissing: create })).id;
  if (patch.country !== undefined) row.country = String(patch.country || 'US').toUpperCase();
  if (patch.priority !== undefined) row.priority = Math.max(1, Math.min(10, Math.round(Number(patch.priority) || 5)));
  if (patch.enabled !== undefined) row.enabled = !!patch.enabled;
  if (patch.enabled === true) {
    // Resuming paused prompts uses plan room (enabled prompts across the organization count). The
    // database checks and resumes them together under the organization's lock: all or none.
    const { error } = await db.rpc('enable_prompts_within_limit', { p_workspace_id: workspaceId, p_ids: unique, p_partial: false });
    if (isLimitError(error)) throw await limitReached(db, workspaceId, error!.message.slice('limit_reached:'.length));
    if (error) throw new Error(error.message);
  }
  if (patch.frequency !== undefined) row.frequency = patch.frequency;
  if (patch.targetModels !== undefined) {
    row.target_models = allowedPlatforms(patch.targetModels ?? null, await entitledPlatforms(db, workspaceId));
  }
  if (!Object.keys(row).length) throw new TrackingError('validation_error', 'Nothing to change.');

  const { data, error } = await db
    .from('ai_prompts').update(row).eq('workspace_id', workspaceId).in('id', unique).select();
  if (error) throw new Error(error.message);
  const found = new Set(((data ?? []) as { id: string }[]).map((p) => p.id));
  return { prompts: (data ?? []) as Record<string, unknown>[], notFound: unique.filter((id) => !found.has(id)) };
}

/** Delete prompts in this workspace. Their past executions stay in analytics. */
export async function deletePrompts(
  db: Db,
  { workspaceId, ids }: { workspaceId: string; ids: string[] },
): Promise<{ deleted: string[]; notFound: string[] }> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) throw new TrackingError('validation_error', 'Which prompts? Pass at least one id.');
  const { data, error } = await db
    .from('ai_prompts').delete().eq('workspace_id', workspaceId).in('id', unique).select('id');
  if (error) throw new Error(error.message);
  const deleted = ((data ?? []) as { id: string }[]).map((p) => p.id);
  return { deleted, notFound: unique.filter((id) => !deleted.includes(id)) };
}

export interface PromptRow {
  id: string; prompt_text: string; topic_id: string; topic: string | null; enabled: boolean; country: string | null; priority: number | null;
  target_models: string[] | null; tag_ids: string[] | null; branding: string | null; intent: string | null;
  last_run_at: string | null; next_run_at: string | null; created_at: string;
}

/**
 * Tracked prompts, newest first, with their topic's name. Filters are optional and combine; `after`
 * is the key of the last row of the previous page (ops/paging.ts).
 */
/**
 * The name on an embedded many-to-one row. PostgREST sends one object; the query builder's inferred
 * type after the keyset helper says a list, so both are read.
 */
function embeddedName(row: { name: string } | { name: string }[] | null): string | null {
  return (Array.isArray(row) ? row[0]?.name : row?.name) ?? null;
}

export async function listPrompts(
  db: Db,
  { workspaceId, topic, enabled, search, filter, after, limit = 200 }: {
    workspaceId: string; topic?: string; enabled?: boolean; search?: string; filter?: PromptFilter; after?: string[] | null; limit?: number;
  },
): Promise<{ prompts: PromptRow[]; total: number }> {
  let q = db
    .from('ai_prompts')
    .select('id, prompt_text, topic_id, enabled, country, priority, target_models, tag_ids, branding, intent, last_run_at, next_run_at, created_at, ai_topics(name)', { count: 'exact' })
    .eq('workspace_id', workspaceId);
  if (topic) q = q.eq('topic_id', (await resolveTopic(db, { workspaceId, topic })).id);
  if (enabled !== undefined) q = q.eq('enabled', enabled);
  if (search?.trim()) q = q.ilike('prompt_text', `%${search.trim().replace(/[%_]/g, '')}%`);
  if (filter) q = applyPromptFilter(q, filter);
  q = pgKeyset(q, 'created_at', 'desc', after ?? null);
  const { data, error, count } = await q.limit(Math.min(limit, 1001));
  if (error) throw new Error(error.message);
  const prompts: PromptRow[] = (data ?? []).map(({ ai_topics, ...p }) => ({
    ...p,
    topic: embeddedName(ai_topics),
    // Both columns have defaults; a row read back always carries them.
    enabled: p.enabled ?? true,
    created_at: p.created_at ?? '',
  }));
  return { prompts, total: count ?? prompts.length };
}

/** Topics with how many prompts each holds, alphabetical. */
export async function listTopics(db: Db, { workspaceId }: { workspaceId: string }): Promise<{ id: string; name: string; description: string | null; enabled: boolean; prompts: number }[]> {
  const { data, error } = await db
    .from('ai_topics')
    .select('id, name, description, enabled, ai_prompts(count)')
    .eq('workspace_id', workspaceId)
    .order('name');
  if (error) throw new Error(error.message);
  return (data ?? []).map((t) => ({ id: t.id, name: t.name, description: t.description ?? null, enabled: t.enabled !== false, prompts: t.ai_prompts?.[0]?.count ?? 0 }));
}

/** Rename, describe, pause or resume a topic (by id or name). */
export async function updateTopic(
  db: Db,
  { workspaceId, topic, name, description, enabled }: { workspaceId: string; topic: string; name?: string; description?: string | null; enabled?: boolean },
): Promise<Topic & { description: string | null; enabled: boolean }> {
  const t = await resolveTopic(db, { workspaceId, topic });
  const row: TablesUpdate<'ai_topics'> = {};
  if (name !== undefined) {
    const clean = String(name).trim();
    if (!clean) throw new TrackingError('validation_error', 'A topic needs a name.');
    row.name = clean;
  }
  if (description !== undefined) row.description = description;
  if (enabled !== undefined) row.enabled = !!enabled;
  if (!Object.keys(row).length) throw new TrackingError('validation_error', 'Nothing to change.');
  const { data, error } = await db.from('ai_topics').update(row).eq('id', t.id).eq('workspace_id', workspaceId).select('id, name, description, enabled').single();
  if (error) throw new Error(error.message);
  await invalidateWorkspaceContext(workspaceId);
  return data as Topic & { description: string | null; enabled: boolean };
}

/**
 * Delete topics. Their prompts go with them (ai_prompts.topic_id cascades), which is why the
 * preview names how many; past executions stay in analytics.
 */
export async function topicDeletionImpact(db: Db, { workspaceId, topics }: { workspaceId: string; topics: string[] }) {
  const resolved = await Promise.all(topics.map((t) => resolveTopic(db, { workspaceId, topic: t })));
  const { count } = await db.from('ai_prompts').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).in('topic_id', resolved.map((t) => t.id));
  return { topics: resolved, prompts: count ?? 0 };
}

export async function deleteTopics(db: Db, { workspaceId, topics }: { workspaceId: string; topics: string[] }): Promise<{ deleted: Topic[]; prompts: number }> {
  const impact = await topicDeletionImpact(db, { workspaceId, topics });
  const { error } = await db.from('ai_topics').delete().eq('workspace_id', workspaceId).in('id', impact.topics.map((t) => t.id));
  if (error) throw new Error(error.message);
  await invalidateWorkspaceContext(workspaceId);
  return { deleted: impact.topics, prompts: impact.prompts };
}
