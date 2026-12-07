import { generateText, Output } from 'ai';
import { z } from 'zod';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import { flatten, quoteAppears } from './normalize';
import type { CheckableFact, MinedStatement, PerceptionBrand, PerceptionPromptType, Tone, Verdict } from './types';
import type { Db } from '@/lib/supabase/db';

/**
 * Statement extraction + fact judging, one model call per perception answer.
 *
 * Why one call: the claims to judge and the facts to judge them by fit in one context (a workspace's
 * checkable facts are a few dozen short sentences), and a separate judge call would re-read the same
 * answer to decide the same thing. The model returns statements with verbatim quotes; everything it
 * could invent is checked here: a statement must name a listed brand, its quote must appear in the
 * answer, and a verdict needs a real fact id.
 *
 * Model: measured on real tracked answers. Gemini 3 Flash found 61 statements where
 * 3.1 Flash Lite found 23 (24 claims vs 2) and caught a real contradiction Lite missed; with low
 * thinking it takes ~6s an answer. The weekly volume is small, so quality wins over price here.
 */
export const PERCEPTION_MODEL = 'google/gemini-3-flash';

/**
 * Extraction is careful reading, not reasoning: default thinking made Gemini 3 Flash take ~74s per
 * answer for the same statements. Low thinking keeps the quality and brings it to seconds.
 */
export const LOW_THINKING = {
  google: { thinkingConfig: { thinkingLevel: 'low' } },
  openai: { reasoningEffort: 'low' },
} as const;

const MAX_ANSWER_CHARS = 14_000;
const MAX_STATEMENTS = 40;

const schema = z.object({
  statements: z.array(z.object({
    brand: z.string().describe('the brand this statement is about, copied exactly from the BRANDS list'),
    kind: z.enum(['attribute', 'objection', 'claim']),
    label: z.string().describe('attribute / objection: a short, generic noun phrase (1 to 4 words). claim: empty string'),
    claim: z.string().describe('claim: one self-contained factual sentence that names the brand. attribute / objection: empty string'),
    quote: z.string().describe('the exact words from the ANSWER this statement is based on, copied verbatim (max ~200 characters)'),
    tone: z.enum(['positive', 'neutral', 'negative']),
    fact: z.string().describe('claim about the OWN brand only: the id of the one fact it is judged against (e.g. "F3"), else empty string'),
    verdict: z.enum(['supported', 'contradicted', 'unrelated']).describe('claim about the OWN brand only: supported / contradicted by that fact, or unrelated when no fact covers it. Otherwise "unrelated"'),
  })),
});

export interface ExtractInput {
  answer: string;
  promptText: string;
  promptType: PerceptionPromptType;
  brands: PerceptionBrand[];
  own: PerceptionBrand | null;
  facts: CheckableFact[];
  category?: string | null;
  /** The workspace's current labels, so the same idea keeps the same label across answers. */
  labels?: { attribute: string[]; objection: string[] };
}

export interface ExtractResult {
  statements: MinedStatement[];
  /** Tracked brand ids named in the answer, in order of first appearance. */
  brandsNamed: string[];
  dropped: number;
}

const TYPE_HINT: Record<PerceptionPromptType, string> = {
  evaluate: 'The question asked for an evaluation of a brand (strengths and weaknesses).',
  objection: 'The question asked why someone might NOT choose a brand. Most of the answer is objections.',
  head_to_head: 'The question compared two brands.',
  best_for: 'The question asked which product is best for a need. Brands are ranked or recommended.',
  fact: 'The question asked a factual question about a brand (a feature, price, integration or policy).',
};

function instructions(input: ExtractInput, factIndex: Map<string, CheckableFact>): string {
  const brandList = input.brands
    .map((b) => `- ${b.name}${b.isOwn ? ' (OWN BRAND)' : ''}${b.aliases.length > 1 ? `  [also written: ${b.aliases.filter((a) => a !== b.name).slice(0, 4).join(', ')}]` : ''}`)
    .join('\n');
  const facts = input.own && factIndex.size
    ? Array.from(factIndex.entries()).map(([id, f]) => `${id}: ${f.content.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')
    : '(none)';

  return [
    `You read an AI assistant's answer and list what it says about specific brands.`,
    input.category ? `The brands are ${input.category}.` : '',
    TYPE_HINT[input.promptType],
    ``,
    `BRANDS (only these count):`,
    brandList,
    ``,
    `List every statement the answer makes about one of these brands, in the order they appear. Three kinds:`,
    `1. attribute: a quality or characteristic the answer ascribes to the brand, good or bad. The label names the QUALITY in neutral, generic words so the same quality gets the same label in any answer: "ease of setup" (not "very easy to set up"), "pricing" (not "expensive"), "integrations", "customer support", "reporting depth", "data accuracy". tone says how the answer judges it.`,
    `2. objection: a reason the answer gives why someone might NOT choose the brand: a drawback, limitation, risk, caveat or "not ideal for". The label names the concern in 2 to 4 words: "limited integrations", "steep learning curve", "high price for small teams". tone is always negative.`,
    `3. claim: a specific, checkable factual assertion about the brand: prices and plans, features it has or lacks, integrations, platforms, limits, company facts. Not opinions or praise. One assertion per claim, rewritten as a self-contained sentence that names the brand ("SourceLoop syncs attribution data to Salesforce."). A factual objection ("it does not integrate with Salesforce") is listed twice: once as an objection and once as a claim, with the same quote.`,
    input.labels && (input.labels.attribute.length || input.labels.objection.length)
      ? `\nEXISTING LABELS. When a statement means the same thing as one of these, use that exact label instead of a new one:\n- attribute: ${input.labels.attribute.join('; ') || '(none)'}\n- objection: ${input.labels.objection.join('; ') || '(none)'}`
      : '',
    ``,
    `Rules:`,
    `- quote: copy the exact words from the answer (you may drop markdown symbols like ** or links). Never paraphrase a quote. Keep it to the relevant sentence or clause.`,
    `- One brand per statement. Skip generic statements about the whole category. Skip brands not in the list.`,
    `- A passing mention with nothing said about the brand is not a statement. Neither is only naming its category or who it competes with ("X is a competitor", "X competes with Y").`,
    `- At most ${MAX_STATEMENTS} statements; prefer the most specific ones.`,
    ``,
    `Fact check (claims about the OWN brand only): judge each against the FACTS below. supported = a fact confirms it. contradicted = a fact says otherwise, including when the claim says the brand lacks something a fact says it has, or understates it ("only X" when the fact lists X and Y). unrelated = no fact covers it. Use only these facts, never outside knowledge. Give the fact id you judged against for supported and contradicted.`,
    ``,
    `FACTS:`,
    facts,
  ].filter((l) => l !== '').join('\n');
}

/** Tracked brand ids named in the answer, by first appearance (whole-word match on names and aliases). */
export function brandsNamedIn(answerFlat: string, brands: PerceptionBrand[]): string[] {
  const firsts: { id: string; at: number }[] = [];
  for (const b of brands) {
    let at = Number.MAX_SAFE_INTEGER;
    for (const alias of b.aliases) {
      const a = flatten(alias);
      if (a.length < 2) continue;
      const re = new RegExp(`(?<![a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i');
      const m = re.exec(answerFlat);
      if (m && m.index < at) at = m.index;
    }
    if (at !== Number.MAX_SAFE_INTEGER) firsts.push({ id: b.id, at });
  }
  return firsts.sort((x, y) => x.at - y.at).map((f) => f.id);
}

const TONE: Record<string, Tone> = { positive: 1, neutral: 0, negative: -1 };

export async function extractStatements(
  input: ExtractInput,
  meter: { db: Db; workspaceId: string; answerId: string },
  model: string = PERCEPTION_MODEL,
): Promise<ExtractResult> {
  const answer = (input.answer ?? '').slice(0, MAX_ANSWER_CHARS);
  const answerFlat = flatten(answer);
  const brandsNamed = brandsNamedIn(answerFlat, input.brands);
  if (answer.trim().length < 80 || !brandsNamed.length) return { statements: [], brandsNamed, dropped: 0 };

  const factIndex = new Map<string, CheckableFact>(input.facts.map((f, i) => [`F${i + 1}`, f]));
  const byName = new Map<string, PerceptionBrand>();
  for (const b of input.brands) for (const a of b.aliases) byName.set(flatten(a), b);

  const startedAt = Date.now();
  const result = await generateText({
    model: languageModel(model),
    providerOptions: { ...gatewayOptions({ feature: 'perception-analysis', workspaceId: meter.workspaceId }), ...LOW_THINKING },
    output: Output.object({ schema }),
    temperature: 0,
    system: instructions(input, factIndex),
    prompt: `QUESTION: ${input.promptText}\n\nANSWER:\n"""\n${answer}\n"""`,
  });
  await recordModelUsage(meter.db, result, {
    workspace_id: meter.workspaceId,
    feature: 'perception-analysis',
    action_type: 'chat-completion',
    model,
    started_at: startedAt,
    request_metadata: { step: 'extract', answer_id: meter.answerId },
  });

  const raw = (result.output as z.infer<typeof schema>).statements ?? [];
  const kept: (MinedStatement & { at: number })[] = [];
  let dropped = 0;
  const seen = new Set<string>();

  for (const s of raw.slice(0, MAX_STATEMENTS * 2)) {
    const brand = byName.get(flatten(s.brand));
    const quote = (s.quote ?? '').trim();
    if (!brand || !quoteAppears(answerFlat, quote)) { dropped++; continue; }
    const term = s.kind === 'claim' ? '' : (s.label ?? '').trim().slice(0, 80);
    const claim = s.kind === 'claim' ? (s.claim ?? '').trim().slice(0, 300) : '';
    if ((s.kind !== 'claim' && term.length < 2) || (s.kind === 'claim' && claim.length < 8)) { dropped++; continue; }

    const dedupe = `${brand.id}|${s.kind}|${flatten(term || claim)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    let factId: string | null = null;
    let verdict: Verdict | undefined;
    if (s.kind === 'claim') {
      const fact = s.fact ? factIndex.get(s.fact.trim().toUpperCase()) : undefined;
      if (brand.isOwn && fact && (s.verdict === 'supported' || s.verdict === 'contradicted')) {
        factId = fact.id;
        verdict = s.verdict;
      } else {
        verdict = 'unrelated';
      }
    }

    const at = answerFlat.indexOf(flatten(quote).slice(0, 40));
    kept.push({
      brandId: brand.id,
      kind: s.kind,
      term,
      claim,
      quote: quote.slice(0, 400),
      tone: s.kind === 'objection' ? -1 : TONE[s.tone] ?? 0,
      ordinal: 0,
      factId,
      verdict,
      at: at < 0 ? Number.MAX_SAFE_INTEGER : at,
    });
    if (kept.length >= MAX_STATEMENTS) break;
  }

  // Order by where the quote sits in the answer, then number each (brand, kind) run: the first
  // objection the answer raises about a brand is ordinal 1, which the prominence scores reward.
  kept.sort((a, b) => a.at - b.at);
  const counters = new Map<string, number>();
  const statements: MinedStatement[] = kept.map(({ at: _at, ...s }) => {
    const k = `${s.brandId}|${s.kind}`;
    const n = (counters.get(k) ?? 0) + 1;
    counters.set(k, n);
    return { ...s, ordinal: Math.min(n, 255) };
  });

  return { statements, brandsNamed, dropped };
}
