/**
 * The two model calls: suggest topics, then fill the planned slots with prompts.
 * Both read the brand context and the numbered real questions. The writer is told exactly how many
 * prompts each slot needs (plus a spare), and which real question it rewrote, so every prompt can
 * show where it came from. Labels are re-checked afterwards (see index.ts); the model is trusted for
 * wording, not for the mix.
 */

import { generateText, Output } from 'ai';
import { z } from 'zod';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import type { BrandContext } from './context';
import type { Slot } from './plan';
import type { Evidence, Market } from './types';
import { cleanBrandName } from './text';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';
import type { Db } from '@/lib/supabase/db';

/** Judgment and wording decide whether a prompt set is worth tracking, so this is the strong model. */
const DISCOVERY_MODEL = 'anthropic/claude-sonnet-5';

async function call<S extends z.ZodTypeAny>(
  db: Db,
  workspaceId: string,
  schema: S,
  system: string,
  prompt: string,
  maxOutputTokens: number,
): Promise<z.infer<S>> {
  const startedAt = Date.now();
  const result = await generateText({
    model: languageModel(DISCOVERY_MODEL),
    providerOptions: gatewayOptions({ feature: 'prompts-generator', workspaceId }),
    output: Output.object({ schema }),
    system,
    prompt,
    // A person is usually waiting: low reasoning keeps quality and answers sooner. The budget covers
    // reasoning as well as the answer, so it is generous; a cut-off reply returns nothing.
    reasoning: 'low',
    maxOutputTokens,
  });
  await recordModelUsage(db, result, {
    workspace_id: workspaceId,
    feature: 'prompts-generator',
    action_type: 'chat-completion',
    model: DISCOVERY_MODEL,
    started_at: startedAt,
  }).catch((e) => void log.warn('prompt discovery usage not recorded', { error: errorMessage(e) }));
  return result.output;
}

const evidenceList = (items: Evidence[]) =>
  items.length
    ? items.map((e, i) => `${i + 1}. [${e.source}${e.weight ? ` ${Math.round(e.weight)}` : ''}] ${e.text}`).join('\n')
    : '(no real search or community data available for this brand yet)';

const SYSTEM = `You help a brand choose which questions to track in AI assistants (ChatGPT, Perplexity, Gemini, Google AI Overviews). Good tracked prompts are the questions real buyers ask when looking for what this brand sells, so the brand can see whether AI answers recommend it. Ground everything in the brand context and the real questions provided. Never invent products or features the brand does not offer.`;

const topicSchema = z.object({
  topics: z.array(z.object({
    name: z.string().describe('2 to 4 words, a buying area or problem, e.g. "HIPAA texting", "School messaging"'),
    why: z.string().describe('One short sentence: why buyers of this brand ask about it'),
    evidence: z.array(z.number().int()).describe('Numbers of the real questions that belong to this topic'),
    search_phrases: z.array(z.string()).describe('1 or 2 short phrases a buyer would search for on Google or Reddit about this topic, in the market language, e.g. "hipaa compliant texting app"'),
  })),
  personas: z.array(z.string()).describe('2 to 4 buyer personas, 1 to 3 words each, e.g. "Clinic manager"'),
});

export async function suggestTopics(
  db: Db,
  workspaceId: string,
  ctx: BrandContext,
  evidence: Evidence[],
  opts: { count: number; context?: string; language: string },
) {
  const prompt = [
    `BRAND CONTEXT\n${ctx.block}`,
    ctx.competitors.length ? `Competitors: ${ctx.competitors.slice(0, 12).join(', ')}` : '',
    ctx.existingTopics.length ? `Topics the brand already tracks (reuse one by its exact name when it fits):\n${ctx.existingTopics.map((t) => `- ${t.name}`).join('\n')}` : '',
    opts.context ? `Guidance from the team: ${opts.context}` : '',
    `REAL QUESTIONS (source and weight in brackets: impressions for search, occurrences for AI fan-outs, score for Reddit)\n${evidenceList(evidence)}`,
    `Suggest ${opts.count} topics to track, strongest buying demand first. Each must be a distinct area where buyers compare or choose solutions like this brand's. Not the brand name, not generic ("Software"), not something the brand does not sell. Name topics in ${opts.language}. Assign each real question number to at most one topic; leave out questions unrelated to what the brand sells.`,
  ].filter(Boolean).join('\n\n');
  return call(db, workspaceId, topicSchema, SYSTEM, prompt, 8000);
}

const promptSchema = z.object({
  prompts: z.array(z.object({
    slot: z.number().int().describe('The slot number this prompt fills'),
    text: z.string(),
    persona: z.string().describe('One of the personas'),
    evidence: z.number().int().nullable().describe('The real question number it was written from, or null'),
  })),
});

const INTENT_RULES = `Intents:
- informational: learning about a problem or category, no product in mind ("How long does 10DLC registration take?")
- commercial: comparing or shortlisting options: best, top, vs, alternatives, which tool ("Which HIPAA texting platforms include a BAA?")
- transactional: ready to act now: buy, sign up, pricing, free trial, get a quote ("Sign up for a school texting app that translates messages")`;

export async function writePrompts(
  db: Db,
  workspaceId: string,
  ctx: BrandContext,
  evidence: Evidence[],
  opts: { slots: Slot[]; market: Market; personas: string[]; context?: string; avoid: string[] },
) {
  const brand = cleanBrandName(ctx.brandName) || 'the brand';
  const slotLines = opts.slots
    .map((s) => `Slot ${s.index}: topic "${s.topic}", ${s.branding === 'branded' ? `BRANDED (must name ${brand})` : `NON-BRANDED (must not name ${brand})`}, ${s.intent}, write ${s.n + 1}`)
    .join('\n');
  const prompt = [
    `BRAND CONTEXT\n${ctx.block}`,
    ctx.competitors.length ? `Competitors: ${ctx.competitors.slice(0, 12).join(', ')}` : '',
    opts.context ? `Guidance from the team: ${opts.context}` : '',
    `Personas: ${opts.personas.length ? opts.personas.join(', ') : 'infer 2 to 4 buyer personas from the context and reuse them consistently'}`,
    `REAL QUESTIONS\n${evidenceList(evidence)}`,
    opts.avoid.length ? `Already tracked (do not repeat or lightly reword these):\n${opts.avoid.slice(0, 120).map((a) => `- ${a}`).join('\n')}` : '',
    INTENT_RULES,
    `SLOTS\n${slotLines}`,
    `Write the prompts for every slot, in ${opts.market.language} for buyers in ${opts.market.country}.
Rules:
- Each prompt is one question or request a real person would type into an AI assistant: natural, specific, 8 to 25 words, no quotation marks, no hashtags, no years or dates (prompts are tracked for months).
- Where a real question fits a slot, rewrite it into a clean natural prompt keeping its meaning, and give its number. Otherwise write a new one and give null.
- BRANDED prompts name ${brand}, and vary the angle: fit for a use case, pricing, reviews or reputation, alternatives to ${brand}, a specific capability, or a comparison with a named competitor (at most one comparison per slot). NON-BRANDED prompts never name ${brand}; they may name competitors.
- Every prompt must be about something ${brand} actually offers, and must match its slot's topic and intent.
- Vary the angle and the persona within a slot; no two prompts should be rewordings of each other.`,
  ].filter(Boolean).join('\n\n');
  const wanted = opts.slots.reduce((a, s) => a + s.n + 1, 0);
  return call(db, workspaceId, promptSchema, SYSTEM, prompt, Math.min(32000, 4000 + wanted * 120));
}
