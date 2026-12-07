/**
 * Bulk edits from the prompt tables' selection bar: pause/resume (resume only up to the plan's room),
 * move to a topic, or set branding or intent. Writes through lib/tracking's updatePrompts, like every
 * other door. A move skips prompts whose text and market already exist in the target topic
 * (ai_prompts is unique on topic_id, prompt_text, country), so one clash does not sink the batch.
 */

import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import { updatePrompts, resolveTopic, promptLimit, TrackingError } from '@/lib/tracking';
import { BRANDING_VALUES, INTENT_VALUES } from '@/lib/ai-visibility/prompt-tags';
import { inngest } from '@/inngest/client';
import type { TablesUpdate } from '@/types/database';

const MAX = 1000;

export const POST = route({
  body: z.object({
    prompt_ids: z.unknown(), enabled: z.unknown(), topic_id: z.unknown(), branding: z.unknown(), intent: z.unknown(),
  }),
}, async ({ body, db, workspaceId }) => {
  const ids = Array.isArray(body.prompt_ids)
    ? [...new Set(body.prompt_ids.filter((x: unknown): x is string => typeof x === 'string' && !!x))]
    : [];
  if (!ids.length) throw new RouteError(400, 'Pick at least one prompt.');
  if (ids.length > MAX) throw new RouteError(400, `At most ${MAX} prompts at a time.`);

  try {
    if (typeof body.enabled === 'boolean') {
      if (body.enabled) {
        // Turning prompts back on uses plan room (enabled prompts across the org count), so only as
        // many as fit are resumed, checked and written together under the organization's lock.
        const { data: paused } = await db.from('ai_prompts').select('id').eq('workspace_id', workspaceId).in('id', ids).eq('enabled', false);
        const { data: resumed, error } = await db.rpc('enable_prompts_within_limit', { p_workspace_id: workspaceId, p_ids: ids, p_partial: true });
        if (error) throw new Error(error.message);
        const done = (resumed as string[] | null) ?? [];
        const skipped = Math.max(0, (paused?.length ?? 0) - done.length);
        const room = skipped ? await promptLimit(db, workspaceId) : null;
        return { updated: done.length, skipped, overLimit: skipped, limit: room ? { used: room.current_count, limit: room.prompt_limit } : null };
      }
      const { prompts } = await updatePrompts(db, { workspaceId, ids, patch: { enabled: false } });
      return { updated: prompts.length, skipped: 0, overLimit: 0 };
    }

    // A label chosen here is marked as set by the person, so automatic labelling never overwrites it.
    // 'auto' hands it back: the database re-checks branding at once, and intent is cleared and re-read.
    for (const [field, values] of [['branding', BRANDING_VALUES], ['intent', INTENT_VALUES]] as const) {
      const v = body[field];
      if (typeof v !== 'string') continue;
      if (v !== 'auto' && !(values as readonly string[]).includes(v)) {
        throw new RouteError(400, `Unknown ${field}.`);
      }
      const row: TablesUpdate<'ai_prompts'> = field === 'branding'
        ? (v === 'auto' ? { branding_source: 'auto' } : { branding: v, branding_source: 'user' })
        : (v === 'auto' ? { intent_source: 'auto' } : { intent: v, intent_source: 'user' });
      const { data, error } = await db.from('ai_prompts').update(row)
        .eq('workspace_id', workspaceId).in('id', ids).select('id');
      if (error) throw new Error(error.message);
      if (field === 'intent' && v === 'auto') {
        // Best effort: the hourly sweep labels the prompts anyway if this event is lost.
        await inngest.send({ name: 'ai-visibility/prompts.added', data: { workspaceId } }).catch((e) =>
          log.child({ route: 'ai-visibility/prompts/bulk', workspace_id: workspaceId }).warn('intent labelling not queued', { error: errorMessage(e) }));
      }
      return { updated: data?.length ?? 0, skipped: 0 };
    }

    if (typeof body.topic_id === 'string' && body.topic_id) {
      const topic = await resolveTopic(db, { workspaceId, topic: body.topic_id });

      const [{ data: selected, error: selErr }, { data: existing, error: exErr }] = await Promise.all([
        db.from('ai_prompts').select('id, topic_id, prompt_text, country')
          .eq('workspace_id', workspaceId).in('id', ids),
        db.from('ai_prompts').select('id, prompt_text, country')
          .eq('workspace_id', workspaceId).eq('topic_id', topic.id),
      ]);
      if (selErr || exErr) throw new Error((selErr || exErr)!.message);

      const key = (p: { prompt_text: string; country: string | null }) => `${p.prompt_text}\u0000${p.country ?? ''}`;
      const taken = new Set(((existing ?? []) as { prompt_text: string; country: string | null }[]).map(key));
      const move: string[] = [];
      let skipped = 0;
      for (const p of (selected ?? []) as { id: string; topic_id: string; prompt_text: string; country: string | null }[]) {
        if (p.topic_id === topic.id) continue; // already there
        const k = key(p);
        // Also catches two selected prompts with the same text and market landing together.
        if (taken.has(k)) { skipped++; continue; }
        taken.add(k);
        move.push(p.id);
      }

      if (!move.length) return { updated: 0, skipped, topic };
      const { prompts } = await updatePrompts(db, { workspaceId, ids: move, patch: { topic: topic.id } });
      return { updated: prompts.length, skipped, topic };
    }

    throw new RouteError(400, 'Nothing to change.');
  } catch (error) {
    if (error instanceof TrackingError) {
      throw new RouteError(error.code === 'not_found' ? 404 : error.code === 'limit_reached' ? 403 : 400, error.message);
    }
    // A concurrent edit can still hit the unique index between the check and the write.
    if (/duplicate key|unique/i.test(errorMessage(error, ''))) {
      throw new RouteError(409, 'Some of these prompts already exist in that topic. Nothing was moved.');
    }
    throw error;
  }
});
