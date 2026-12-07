/**
 * Server-side reads and writes for prompt tags. Every function takes the admin client handed out once
 * membership is verified (route() in the app routes); each query is pinned to that workspace id.
 * Integrity (no duplicate, unknown or foreign tag ids on a prompt; a deleted tag leaves every prompt)
 * is enforced by the database triggers (ai_prompts_clean_tag_ids, prompt_tags_detach), not here.
 */
import { RouteError } from '@/lib/route/error';
import type { Db } from '@/lib/supabase/db';

export const TAG_COLORS = ['gray', 'slate', 'red', 'amber', 'green', 'teal', 'blue', 'purple'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export interface PromptTag {
  id: string;
  name: string;
  color: TagColor;
  prompt_count: number;
}

/** A refusal app routes answer as is (it is a RouteError); other callers map `status` themselves. */
export class TagError extends RouteError {
  constructor(message: string, status: number) {
    super(status, message);
    this.name = 'TagError';
  }
}

const MAX_NAME = 60;

function cleanName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new TagError('Give the tag a name.', 400);
  if (name.length > MAX_NAME) throw new TagError(`Tag names can be up to ${MAX_NAME} characters.`, 400);
  return name;
}

function cleanColor(raw: unknown): TagColor | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!TAG_COLORS.includes(raw as TagColor)) throw new TagError('Unknown tag colour.', 400);
  return raw as TagColor;
}

function uuidList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)))];
}

function duplicateName(error: { code?: string } | null) {
  return error?.code === '23505';
}

/** One field of a request body that has not been validated yet. */
function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[key] : undefined;
}

/** The colour column is free text in Postgres, but only cleanColor's TAG_COLORS are ever written. */
function asTag<T extends { color: string }>(row: T): T & { color: TagColor } {
  return { ...row, color: row.color as TagColor };
}

export async function listTags(db: Db, workspaceId: string): Promise<PromptTag[]> {
  const { data, error } = await db.rpc('list_prompt_tags', { p_workspace_id: workspaceId });
  if (error) throw new Error(error.message);
  return (data ?? []).map(asTag);
}

export async function createTag(db: Db, workspaceId: string, body: unknown): Promise<PromptTag> {
  const name = cleanName(field(body, 'name'));
  let color = cleanColor(field(body, 'color'));
  if (!color) {
    // Next colour along, so a run of new tags doesn't all come out grey.
    const { count } = await db.from('prompt_tags').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
    color = TAG_COLORS[(count ?? 0) % TAG_COLORS.length];
  }
  const { data, error } = await db
    .from('prompt_tags')
    .insert({ workspace_id: workspaceId, name, color })
    .select('id, name, color')
    .single();
  if (duplicateName(error)) throw new TagError(`A tag called "${name}" already exists.`, 409);
  if (error) throw new Error(error.message);
  return { ...asTag(data), prompt_count: 0 };
}

export async function updateTag(db: Db, workspaceId: string, tagId: string, body: unknown) {
  const patch: { name?: string; color?: TagColor } = {};
  if (field(body, 'name') !== undefined) patch.name = cleanName(field(body, 'name'));
  const color = cleanColor(field(body, 'color'));
  if (color) patch.color = color;
  if (!Object.keys(patch).length) throw new TagError('Nothing to change.', 400);
  const { data, error } = await db
    .from('prompt_tags')
    .update(patch)
    .eq('workspace_id', workspaceId)
    .eq('id', tagId)
    .select('id, name, color')
    .maybeSingle();
  if (duplicateName(error)) throw new TagError(`A tag called "${patch.name}" already exists.`, 409);
  if (error) throw new Error(error.message);
  if (!data) throw new TagError('Tag not found.', 404);
  return asTag(data);
}

/** Delete a tag. The database trigger takes it off every prompt in the same statement. */
export async function deleteTag(db: Db, workspaceId: string, tagId: string) {
  const { data, error } = await db
    .from('prompt_tags')
    .delete()
    .eq('workspace_id', workspaceId)
    .eq('id', tagId)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new TagError('Tag not found.', 404);
}

/**
 * Change which tags prompts wear.
 *   { prompt_ids, set }          replace one or more prompts' tags outright (the cell picker)
 *   { prompt_ids, add, remove }  add and/or remove across many prompts (the selection bar)
 * Returns how many prompts were updated.
 */
export async function assignTags(db: Db, workspaceId: string, body: unknown): Promise<number> {
  const promptIds = uuidList(field(body, 'prompt_ids'));
  if (!promptIds.length) throw new TagError('Pick at least one prompt.', 400);
  if (promptIds.length > 2000) throw new TagError('Too many prompts in one change.', 400);

  const set = field(body, 'set');
  if (Array.isArray(set)) {
    const { data, error } = await db
      .from('ai_prompts')
      .update({ tag_ids: uuidList(set) })
      .eq('workspace_id', workspaceId)
      .in('id', promptIds)
      .select('id');
    if (error) throw new Error(error.message);
    return data?.length ?? 0;
  }

  const add = uuidList(field(body, 'add'));
  const remove = uuidList(field(body, 'remove'));
  if (!add.length && !remove.length) throw new TagError('Nothing to change.', 400);
  const { data, error } = await db.rpc('update_prompt_tags', {
    p_workspace_id: workspaceId,
    p_prompt_ids: promptIds,
    p_add: add,
    p_remove: remove,
  });
  if (error) throw new Error(error.message);
  return data ?? 0;
}

