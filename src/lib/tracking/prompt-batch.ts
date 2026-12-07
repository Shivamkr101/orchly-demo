/**
 * Adding a batch of prompts with their labels, behind every "add prompts" surface in the app. Inserts
 * go through addPrompts so limits, entitlements and topics behave as everywhere else; then grouped
 * updates set persona tags, the assigned intent, and labels the person changed in review (marked as
 * theirs so automatic labelling leaves them alone).
 */

import { addPrompts, promptLimit, TrackingError } from './prompts';
import { TAG_COLORS } from '@/lib/ai-visibility/prompt-tag-store';
import { normPrompt } from '@/lib/prompt-discovery/text';
import { INTENTS, type Branding, type Intent } from '@/lib/prompt-discovery/types';
import type { Tables, TablesUpdate } from '@/types/database';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';

export interface BatchPrompt {
  text: string;
  /** Topic id, or a name (created when new). */
  topic: string;
  country: string;
  intent?: Intent;
  /** Set when the person changed the intent in review. */
  intentEdited?: boolean;
  /** Set when the person overrode the branding in review. */
  branding?: Branding;
  brandingEdited?: boolean;
  tags?: string[];
  models?: string[];
}

export interface BatchResult {
  added: number;
  /** Prompts left out because the organization's plan had no room for them. */
  overLimit: number;
  /** Organization-wide usage after this save (enabled prompts across every workspace), when known. */
  limit: { used: number; limit: number } | null;
  /** The inserted rows (id, topic_id, prompt_text, country, ...), for callers that act on them next. */
  prompts?: Tables<'ai_prompts'>[];
  skipped: { text: string; reason: string }[];
  promptIds: string[];
}

/** A CSV can hold up to this many rows; anything past it is reported, not silently dropped. */
const MAX_BATCH = 1000;

async function tagIdsByName(db: Db, workspaceId: string, names: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(names.map((n) => n.trim().replace(/\s+/g, ' ')).filter((n) => n && n.length <= 60))];
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  const { data: existing } = await db.from('prompt_tags').select('id, name').eq('workspace_id', workspaceId);
  const rows = (existing ?? []) as { id: string; name: string }[];
  for (const r of rows) out.set(r.name.trim().toLowerCase(), r.id);
  const missing = wanted.filter((n) => !out.has(n.toLowerCase()));
  if (missing.length) {
    const { data: created, error } = await db
      .from('prompt_tags')
      .insert(missing.map((name, i) => ({ workspace_id: workspaceId, name, color: TAG_COLORS[(rows.length + i) % TAG_COLORS.length] })))
      .select('id, name');
    if (error && error.code !== '23505') throw new Error(error.message);
    for (const r of (created ?? []) as { id: string; name: string }[]) out.set(r.name.trim().toLowerCase(), r.id);
    // A concurrent save may have created one of them; read back anything still missing.
    if (missing.some((n) => !out.has(n.toLowerCase()))) {
      const { data: again } = await db.from('prompt_tags').select('id, name').eq('workspace_id', workspaceId);
      for (const r of (again ?? []) as { id: string; name: string }[]) out.set(r.name.trim().toLowerCase(), r.id);
    }
  }
  return out;
}

export async function savePromptBatch(
  db: Db,
  workspaceId: string,
  items: BatchPrompt[],
): Promise<BatchResult> {
  const skipped: BatchResult['skipped'] = [];
  const { data: existingRows } = await db.from('ai_prompts').select('prompt_text, country').eq('workspace_id', workspaceId).limit(5000);
  const taken = new Set(((existingRows ?? []) as { prompt_text: string; country: string }[]).map((r) => `${normPrompt(r.prompt_text)}|${r.country}`));

  const clean: BatchPrompt[] = [];
  for (const raw of items.slice(MAX_BATCH)) skipped.push({ text: String(raw.text ?? '').trim(), reason: 'too many in one batch' });
  for (const raw of items.slice(0, MAX_BATCH)) {
    const text = String(raw.text ?? '').trim();
    const country = String(raw.country ?? 'US').trim().toUpperCase();
    if (!text || !raw.topic) { skipped.push({ text, reason: 'missing text or topic' }); continue; }
    const key = `${normPrompt(text)}|${country}`;
    if (taken.has(key)) { skipped.push({ text, reason: 'already tracked' }); continue; }
    taken.add(key);
    clean.push({ ...raw, text, country });
  }
  // The plan limit is per organization (enabled prompts across all its workspaces). Add what fits,
  // in the order given, and report the rest rather than refusing the whole batch.
  const room = await promptLimit(db, workspaceId);
  let overLimit = 0;
  if (room?.remaining_prompts != null && clean.length > Math.max(0, room.remaining_prompts)) {
    const fit = Math.max(0, room.remaining_prompts);
    for (const i of clean.slice(fit)) skipped.push({ text: i.text, reason: 'over plan limit' });
    overLimit = clean.length - fit;
    clean.length = fit;
  }
  const usage = (added: number) => (room?.prompt_limit != null ? { used: room.current_count + added, limit: room.prompt_limit } : null);
  if (!clean.length) return { added: 0, overLimit, limit: usage(0), skipped, promptIds: [] };

  const tagMap = await tagIdsByName(db, workspaceId, clean.flatMap((i) => i.tags ?? []));
  const insert = () => addPrompts(db, {
    workspaceId,
    createTopics: true,
    items: clean.map((i) => ({ topic: i.topic, promptText: i.text, country: i.country, targetModels: i.models?.length ? i.models : null })),
  });
  let prompts: Tables<'ai_prompts'>[];
  try {
    ({ prompts } = await insert());
  } catch (e) {
    // Someone else used room between our check and the locked insert: fit to what is left, once.
    if (!(e instanceof TrackingError) || e.code !== 'limit_reached') throw e;
    const now = await promptLimit(db, workspaceId);
    const fit = !now ? 0 : now.remaining_prompts == null ? clean.length : Math.max(0, now.remaining_prompts);
    for (const i of clean.slice(fit)) skipped.push({ text: i.text, reason: 'over plan limit' });
    overLimit += clean.length - Math.min(fit, clean.length);
    clean.length = Math.min(fit, clean.length);
    if (!clean.length) return { added: 0, overLimit, limit: now?.prompt_limit != null ? { used: now.current_count, limit: now.prompt_limit } : null, skipped, promptIds: [] };
    ({ prompts } = await insert());
  }

  // Group identical follow-up changes so a 50-prompt save is a handful of updates, not 50.
  const groups = new Map<string, { patch: TablesUpdate<'ai_prompts'>; ids: string[] }>();
  prompts.forEach((row, n) => {
    const item = clean[n];
    if (!item || !row?.id) return;
    const patch: TablesUpdate<'ai_prompts'> = {};
    const tagIds = [...new Set((item.tags ?? []).map((t) => tagMap.get(t.trim().replace(/\s+/g, ' ').toLowerCase())).filter((id): id is string => !!id))];
    if (tagIds.length) patch.tag_ids = tagIds;
    if (item.intent && (INTENTS as readonly string[]).includes(item.intent)) {
      patch.intent = item.intent;
      patch.intent_source = item.intentEdited ? 'user' : 'auto';
    }
    if (item.brandingEdited && item.branding && item.branding !== row.branding) {
      patch.branding = item.branding;
      patch.branding_source = 'user';
    }
    if (!Object.keys(patch).length) return;
    const key = JSON.stringify(patch);
    if (!groups.has(key)) groups.set(key, { patch, ids: [] });
    groups.get(key)!.ids.push(row.id);
  });
  await Promise.all(
    [...groups.values()].map(async ({ patch, ids }) => {
      const { error } = await db.from('ai_prompts').update(patch).eq('workspace_id', workspaceId).in('id', ids);
      if (error) void log.error('label update failed', error);
    }),
  );

  return { added: prompts.length, overLimit, limit: usage(prompts.length), skipped, promptIds: prompts.map((p) => p.id), prompts };
}
