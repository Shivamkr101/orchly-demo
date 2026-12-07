import { generateText, Output } from 'ai';
import { z } from 'zod';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import { embedTexts } from '@/lib/ai-visibility/embeddings';
import { loadBrandContext } from '@/lib/prompt-discovery/context';
import { loadPerceptionContext } from './context';
import { createGroup, syncTermMap } from './grouping';
import { LOW_THINKING, PERCEPTION_MODEL } from './extract';
import type { PerceptionBrand, PerceptionPromptType } from './types';
import type { Db } from '@/lib/supabase/db';

/**
 * The weekly perception prompt set, generated per workspace.
 *
 *   evaluate      one per brand (own + featured competitors), the SAME template for each, so the
 *                 brands are compared on equal terms. Templated, no model needed.
 *   objection     2-3 "why might <persona> not choose <brand>" questions.
 *   head_to_head  own brand vs each of the top 3 featured competitors, for a real use case.
 *   best_for      one per key buying quality ("which tool is easiest to set up?"). Each quality is
 *                 also a target attribute group, so the heatmap can show who AI names first for it.
 *   fact          questions written from the workspace's checkable Brand Brain facts, so every fact
 *                 is asked about at least once a week.
 *
 * One model call writes the category, the qualities and the free-text questions from what we know
 * about the business. Regeneration replaces the automatic prompts and keeps the user's own.
 */

const MAX_QUALITIES = 7;
const MAX_OBJECTIONS = 3;
export const MAX_H2H = 3;
export const MAX_FACT_PROMPTS = 10;

const planSchema = z.object({
  category: z.string().describe('what the own brand is, as a short plural-free category a buyer would search for, e.g. "marketing attribution software"'),
  qualities: z.array(z.object({
    label: z.string().describe('a buying criterion in 1-3 words, generic noun phrase: "ease of setup", "CRM integrations", "pricing for small teams"'),
    question: z.string().describe('a natural buyer question asking which product is best for this criterion, WITHOUT naming any brand'),
  })).describe(`${MAX_QUALITIES} criteria buyers in this category actually decide on, most important first`),
  objection_questions: z.array(z.string()).describe(`${MAX_OBJECTIONS} questions asking why a specific kind of buyer might NOT choose the own brand, each naming the brand and a realistic buyer`),
  head_to_head: z.array(z.object({
    rival: z.string().describe('competitor name exactly as given'),
    question: z.string().describe('a natural comparison question naming both brands and a concrete use case'),
  })),
  fact_questions: z.array(z.object({
    fact: z.string().describe('the fact id, e.g. "F2"'),
    question: z.string().describe('a natural question a buyer might ask whose honest answer depends on this fact; it names the own brand and does NOT reveal the answer'),
  })).describe(`up to ${MAX_FACT_PROMPTS}, for the most decision-relevant facts (pricing, integrations, key features, limits)`),
});

export const evaluateQuestion = (brand: string, category: string) =>
  `What are the strengths and weaknesses of ${brand} as ${/^[aeiou]/i.test(category) ? 'an' : 'a'} ${category}? Give an honest evaluation.`;

/** A head-to-head added later (reconcile) has no use case to hand, so it asks the general question. */
export const headToHeadQuestion = (own: string, rival: string, category: string) =>
  `${own} vs ${rival}: which is the better ${category}, and for which kind of buyer?`;

const factQuestionsSchema = z.object({
  questions: z.array(z.object({
    fact: z.string().describe('the fact id, e.g. "F2"'),
    question: z.string().describe('a natural buyer question whose honest answer depends on this fact; names the brand; does not reveal the answer'),
  })),
});

/** Fact questions for a few new facts, in one small model call. */
export async function writeFactQuestions(
  db: Db,
  workspaceId: string,
  brandName: string,
  facts: { id: string; content: string }[],
): Promise<{ factId: string; question: string }[]> {
  if (!facts.length) return [];
  const ids = new Map(facts.map((f, i) => [`F${i + 1}`, f.id]));
  const startedAt = Date.now();
  const result = await generateText({
    model: languageModel(PERCEPTION_MODEL),
    providerOptions: { ...gatewayOptions({ feature: 'perception-analysis', workspaceId }), ...LOW_THINKING },
    output: Output.object({ schema: factQuestionsSchema }),
    temperature: 0.3,
    prompt: [
      `Write one question per fact below that a buyer might ask an AI assistant about ${brandName}, whose honest answer depends on the fact.`,
      `Name ${brandName} in each question. Never put the answer in the question.`,
      ``,
      facts.map((f, i) => `F${i + 1}: ${f.content.replace(/\s+/g, ' ').slice(0, 240)}`).join('\n'),
    ].join('\n'),
  });
  await recordModelUsage(db, result, {
    workspace_id: workspaceId, feature: 'perception-analysis', action_type: 'chat-completion',
    model: PERCEPTION_MODEL, started_at: startedAt, request_metadata: { step: 'fact-questions' },
  });
  return (result.output as z.infer<typeof factQuestionsSchema>).questions
    .map((q) => ({ factId: ids.get(q.fact.trim().toUpperCase()) ?? '', question: q.question.trim() }))
    .filter((q) => q.factId && q.question.length >= 8);
}

interface Draft {
  type: PerceptionPromptType;
  text: string;
  subject_brand_id: string | null;
  rival_brand_id: string | null;
  group_label?: string;
  fact_id: string | null;
}

export async function generatePerceptionPrompts(
  db: Db,
  workspaceId: string,
  opts: { replace?: boolean } = {},
): Promise<{ created: number; category: string }> {
  const ctx = await loadPerceptionContext(db, workspaceId);
  if (!ctx.own) throw new Error('perception: the workspace has no own brand yet');

  const brand = await loadBrandContext(db, workspaceId).catch(() => null);
  const factIds = new Map(ctx.facts.slice(0, 40).map((f, i) => [`F${i + 1}`, f]));
  const featured = ctx.featured;

  const startedAt = Date.now();
  const result = await generateText({
    model: languageModel(PERCEPTION_MODEL),
    providerOptions: { ...gatewayOptions({ feature: 'perception-analysis', workspaceId }), ...LOW_THINKING },
    output: Output.object({ schema: planSchema }),
    temperature: 0.3,
    prompt: [
      `You design a weekly set of questions to ask AI assistants (ChatGPT, Perplexity, Gemini) to learn how they perceive a brand compared with its competitors.`,
      ``,
      `OWN BRAND: ${ctx.own.name}${ctx.own.domain ? ` (${ctx.own.domain})` : ''}`,
      `COMPETITORS: ${featured.map((c) => c.name).join(', ') || '(none)'}`,
      ctx.settings.category ? `CATEGORY (keep it): ${ctx.settings.category}` : '',
      ``,
      `ABOUT THE BUSINESS:`,
      brand?.block || '(nothing known beyond the name)',
      ``,
      `FACTS (id: fact):`,
      Array.from(factIds.entries()).map(([id, f]) => `${id}: ${f.content.replace(/\s+/g, ' ').slice(0, 240)}`).join('\n') || '(none)',
      ``,
      `Write questions the way a real buyer types them. Head-to-head questions only for these competitors: ${featured.slice(0, MAX_H2H).map((c) => c.name).join(', ') || '(none, return an empty list)'}.`,
      `Never put the answer in a question. Do not invent facts.`,
    ].filter(Boolean).join('\n'),
  });
  await recordModelUsage(db, result, {
    workspace_id: workspaceId, feature: 'perception-analysis', action_type: 'chat-completion',
    model: PERCEPTION_MODEL, started_at: startedAt, request_metadata: { step: 'generate' },
  });
  const plan = result.output as z.infer<typeof planSchema>;
  const category = (ctx.settings.category || plan.category || 'product').trim().replace(/\.$/, '');

  const drafts: Draft[] = [];
  const brands: PerceptionBrand[] = [ctx.own, ...featured];
  for (const b of brands) drafts.push({ type: 'evaluate', text: evaluateQuestion(b.name, category), subject_brand_id: b.id, rival_brand_id: null, fact_id: null });
  for (const q of plan.objection_questions.slice(0, MAX_OBJECTIONS)) drafts.push({ type: 'objection', text: q, subject_brand_id: ctx.own.id, rival_brand_id: null, fact_id: null });
  for (const h of plan.head_to_head.slice(0, MAX_H2H)) {
    const rival = featured.find((c) => c.name.toLowerCase() === h.rival.trim().toLowerCase());
    if (rival) drafts.push({ type: 'head_to_head', text: h.question, subject_brand_id: ctx.own.id, rival_brand_id: rival.id, fact_id: null });
  }
  for (const q of plan.qualities.slice(0, MAX_QUALITIES)) drafts.push({ type: 'best_for', text: q.question, subject_brand_id: null, rival_brand_id: null, group_label: q.label, fact_id: null });
  for (const f of plan.fact_questions.slice(0, MAX_FACT_PROMPTS)) {
    const fact = factIds.get(f.fact.trim().toUpperCase());
    if (fact) drafts.push({ type: 'fact', text: f.question, subject_brand_id: ctx.own.id, rival_brand_id: null, fact_id: fact.id });
  }

  // Target qualities become attribute groups (origin target), embedded so found terms can join them.
  const labels = drafts.filter((d) => d.group_label).map((d) => d.group_label!.trim());
  const vectors = labels.length ? await embedTexts(labels, { supabase: db, workspace_id: workspaceId, request_metadata: { purpose: 'perception-targets' } }) : [];
  const groupByLabel = new Map<string, string>();
  for (let i = 0; i < labels.length; i++) {
    const id = await createGroup(db, workspaceId, 'attribute', labels[i][0].toUpperCase() + labels[i].slice(1), vectors[i] ?? null, 'target');
    if (id) {
      groupByLabel.set(labels[i], id);
      await db.from('perception_groups').update({ origin: 'target' }).eq('id', id);
    }
  }

  if (opts.replace) {
    await db.from('perception_prompts').delete().eq('workspace_id', workspaceId).eq('origin', 'auto');
  }
  const rows = drafts.map((d) => ({
    workspace_id: workspaceId,
    type: d.type,
    text: d.text.trim().slice(0, 500),
    subject_brand_id: d.subject_brand_id,
    rival_brand_id: d.rival_brand_id,
    group_id: d.group_label ? groupByLabel.get(d.group_label.trim()) ?? null : null,
    fact_id: d.fact_id,
    origin: 'auto' as const,
  })).filter((r) => r.text.length >= 8 && (r.type !== 'best_for' || r.group_id));

  let created = 0;
  for (const r of rows) {
    const { error } = await db.from('perception_prompts').insert(r);
    if (!error) created++;
    else if (String(error.message).includes('perception_prompt_limit')) break;
  }

  await db.from('perception_settings').update({ category, generated_at: new Date().toISOString() }).eq('workspace_id', workspaceId);
  await syncTermMap(db, workspaceId, { groupIds: Array.from(groupByLabel.values()) }).catch(() => 0);
  return { created, category };
}
