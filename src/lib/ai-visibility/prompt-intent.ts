/**
 * Prompt intent: informational (learning, no product in mind), commercial (comparing: "best", "vs",
 * "alternatives") or transactional (ready to buy, sign up, pricing). It needs a model, so prompts wait
 * with NULL until this runs right after they are added, or on the hourly sweep that catches other
 * insert paths and edited text. Only NULL rows set to 'auto' are written; a person's label is kept.
 */

import { generateText, Output } from 'ai';
import { z } from 'zod';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel, EXTRACTION_MODEL } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import type { Db } from '@/lib/supabase/db';

const INTENTS = ['informational', 'commercial', 'transactional'] as const;
type PromptIntent = (typeof INTENTS)[number];

/** Prompts per model call. Short texts, so a batch is a few thousand tokens at most. */
const BATCH = 50;

const schema = z.object({
  labels: z.array(z.object({ n: z.number().int(), intent: z.enum(INTENTS) })),
});

const INSTRUCTIONS =
  `Each line is a question someone might ask an AI assistant. Label the asker's intent.\n\n` +
  `informational: learning about a problem, concept or category; no product in mind yet ` +
  `("what is conversation intelligence", "how do I improve reply rates")\n` +
  `commercial: comparing, evaluating or shortlisting options ("best CRM for startups", "Attio vs HubSpot", ` +
  `"alternatives to Gong", "which tool should I use for...")\n` +
  `transactional: ready to act now: buy, subscribe, sign up, get pricing, start a trial ` +
  `("buy a CRM subscription with call analytics", "Attio pricing", "sign up for a free trial")\n\n` +
  `Return one label per line number.`;

/** Label one batch of prompts from a single workspace. Returns id -> intent for the ones labelled. */
async function labelBatch(
  db: Db,
  workspaceId: string,
  prompts: { id: string; prompt_text: string }[],
): Promise<Map<string, PromptIntent>> {
  const lines = prompts.map((p, i) => `${i + 1}. ${p.prompt_text.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n');
  const startedAt = Date.now();
  const result = await generateText({
    model: languageModel(EXTRACTION_MODEL),
    providerOptions: gatewayOptions({ feature: 'prompts-generator', workspaceId }),
    output: Output.object({ schema }),
    temperature: 0,
    // Each label is ~15 tokens of JSON; generous headroom, since a cut-off reply labels nothing.
    maxOutputTokens: 200 + prompts.length * 40,
    prompt: `${INSTRUCTIONS}\n\n${lines}`,
  });
  await recordModelUsage(db, result, {
    workspace_id: workspaceId,
    feature: 'prompts-generator',
    action_type: 'chat-completion',
    model: EXTRACTION_MODEL,
    started_at: startedAt,
  }).catch((e) => log.error('prompt-intent: usage not recorded', e, { workspace_id: workspaceId }));

  const out = new Map<string, PromptIntent>();
  for (const { n, intent } of result.output.labels) {
    const p = prompts[n - 1];
    if (p) out.set(p.id, intent);
  }
  return out;
}

/**
 * Classify prompts still waiting for an intent. Scoped to one workspace when given (right after an
 * add), otherwise across all workspaces (the sweep). Returns how many prompts were labelled.
 */
export async function classifyPendingIntents(
  db: Db,
  { workspaceId, limit = 1000 }: { workspaceId?: string; limit?: number } = {},
): Promise<number> {
  let q = db.from('ai_prompts').select('id, workspace_id, prompt_text').is('intent', null).eq('intent_source', 'auto').limit(limit);
  if (workspaceId) q = q.eq('workspace_id', workspaceId);
  const { data, error } = await q;
  if (error) throw new Error(`Failed to read prompts awaiting intent: ${error.message}`);

  const byWorkspace = new Map<string, { id: string; prompt_text: string }[]>();
  for (const p of (data ?? []) as { id: string; workspace_id: string; prompt_text: string }[]) {
    if (!byWorkspace.has(p.workspace_id)) byWorkspace.set(p.workspace_id, []);
    byWorkspace.get(p.workspace_id)!.push(p);
  }

  let labelled = 0;
  for (const [ws, prompts] of byWorkspace) {
    for (let i = 0; i < prompts.length; i += BATCH) {
      let labels: Map<string, PromptIntent>;
      try {
        labels = await labelBatch(db, ws, prompts.slice(i, i + BATCH));
      } catch (e) {
        // One bad batch must not strand the rest; these prompts stay NULL and the next sweep retries them.
        log.warn('prompt-intent: batch failed', { workspace_id: ws, error: errorMessage(e) });
        continue;
      }
      for (const intent of INTENTS) {
        const ids = [...labels].filter(([, v]) => v === intent).map(([id]) => id);
        if (!ids.length) continue;
        const { data: updated, error: upErr } = await db
          .from('ai_prompts')
          .update({ intent })
          .in('id', ids)
          .is('intent', null)
          .eq('intent_source', 'auto')
          .select('id');
        if (upErr) throw new Error(`Failed to save intents: ${upErr.message}`);
        labelled += updated?.length ?? 0;
      }
    }
  }
  return labelled;
}
