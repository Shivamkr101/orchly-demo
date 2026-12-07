/**
 * Prompt filters (tags, branding, intent; Postgres only) resolved to the prompt ids the pipes take as
 * `prompt_ids`. So a relabel applies to all history, and because the list is in every cache key it
 * retires stale answers by itself. Values within one filter match ANY; across filters, ALL.
 */
import type { Db } from '@/lib/supabase/db';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const BRANDING_VALUES = ['branded', 'non_branded'] as const;
export const INTENT_VALUES = ['informational', 'commercial', 'transactional'] as const;

/**
 * Sent when the chosen filters match no prompt. Every pipe then returns nothing, which is the right
 * answer, without a special empty path in each route.
 */
export const NO_PROMPTS_ID = '00000000-0000-0000-0000-000000000000';

export interface PromptFilter {
  tagIds: string[];
  branding: string[];
  intent: string[];
  /** Specific prompts (`prompt_id`), e.g. one prompt's drawer. Still resolved within the workspace. */
  promptIds?: string[];
}

function csv(sp: URLSearchParams, key: string): string[] {
  const raw = sp.get(key);
  if (!raw || raw === 'all') return [];
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

/** The `tag_id` request param (csv, 'all' or absent) as a clean list of tag ids. */
function parseTagIds(sp: URLSearchParams): string[] {
  return csv(sp, 'tag_id').filter((s) => UUID_RE.test(s));
}

/** The request's prompt filters: `tag_id`, `branding`, `intent` and `prompt_id` (each csv, 'all' or absent). */
export function parsePromptFilter(sp: URLSearchParams): PromptFilter {
  return {
    tagIds: parseTagIds(sp),
    branding: csv(sp, 'branding').filter((v) => (BRANDING_VALUES as readonly string[]).includes(v)),
    intent: csv(sp, 'intent').filter((v) => (INTENT_VALUES as readonly string[]).includes(v)),
    promptIds: csv(sp, 'prompt_id').filter((s) => UUID_RE.test(s)),
  };
}

export const hasPromptFilter = (f: PromptFilter) =>
  !!(f.tagIds.length || f.branding.length || f.intent.length || f.promptIds?.length);

/** The two filter methods applyPromptFilter calls; a Supabase query over ai_prompts has both. */
export interface PromptFilterable<Q> {
  overlaps(column: 'tag_ids', value: string[]): Q;
  in(column: 'branding' | 'intent' | 'id', values: string[]): Q;
}

/** Narrow a Supabase query over ai_prompts by the filter. */
export function applyPromptFilter<Q extends PromptFilterable<Q>>(query: Q, f: PromptFilter): Q {
  let q = query;
  if (f.tagIds.length) q = q.overlaps('tag_ids', f.tagIds);
  if (f.branding.length) q = q.in('branding', f.branding);
  if (f.intent.length) q = q.in('intent', f.intent);
  if (f.promptIds?.length) q = q.in('id', f.promptIds);
  return q;
}

/**
 * Prompt ids matching the filter, or undefined when no filter is set (meaning: all prompts).
 * One indexed query over the workspace's prompts; sub-millisecond in Postgres even at 500 prompts.
 * `db` must already be scoped to a workspace the caller is a member of.
 */
async function promptIdsForFilter(
  db: Db,
  workspaceId: string,
  f: PromptFilter,
): Promise<string[] | undefined> {
  if (!hasPromptFilter(f)) return undefined;
  const { data, error } = await applyPromptFilter(db.from('ai_prompts').select('id').eq('workspace_id', workspaceId), f);
  if (error) throw new Error(`Failed to resolve prompt filter: ${error.message}`);
  const ids = (data ?? []).map((r) => r.id).sort();
  return ids.length ? ids : [NO_PROMPTS_ID];
}

/** Resolve the request's prompt filters straight from its search params. */
export function promptScopeFromRequest(db: Db, workspaceId: string, sp: URLSearchParams) {

  return promptIdsForFilter(db, workspaceId, parsePromptFilter(sp));
}

/** Spread into pipe params: `{ ...promptIdsParam(ids) }`. Adds nothing when there is no filter. */
export function promptIdsParam(promptIds: string[] | undefined): { prompt_ids?: string[] } {
  return promptIds ? { prompt_ids: promptIds } : {};
}
