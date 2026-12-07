/**
 * Brands, sentiment and products in an AI answer. Known brands (own and competitors, with aliases)
 * are found by matching their names in the text; one structured LLM call discovers other brands and
 * labels sentiment and mention type; every LLM-claimed mention needs a verbatim quote that is in the
 * text, so a name the model invented is dropped. Identity is resolved downstream by BrandResolver.
 */
import { generateText, Output } from 'ai';
import type { Db } from '@/lib/supabase/db';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel, EXTRACTION_MODEL } from '@/lib/ai/models';
import { recordModelUsage, getOrgIdFromWorkspace } from '@/lib/services/ai-usage-logger';
import { z } from 'zod';
import { normalizeName } from '@/lib/brand-identity/normalize';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

/*
 * Sentiment is one label per brand per answer: positive only when the answer recommends or praises
 * the brand, negative when it criticises, warns against or lists drawbacks for it, otherwise neutral.
 * Neutral is the default to counter the model's positivity bias. sentimentScore is derived from the
 * label (100 / 50 / 0) so the two never disagree; averaged over mentions it is the dashboard score.
 */

type MentionType = 'named_recommendation' | 'passing_reference' | 'comparison';
type SentimentLabel = 'positive' | 'negative' | 'neutral';

export interface KnownBrandInput {
  /** canonical display name */
  name: string;
  /** name aliases (incl. canonical) used for gazetteer matching */
  nameAliases: string[];
  isPrimary: boolean;
}

export interface DetectedBrand {
  name: string;
  isKnown: boolean;
  isPrimary: boolean;
  mentionCount: number;
  rank: number;          // 1-based by first appearance among mentioned brands
  firstPosition: number; // char offset of first appearance (0 if unknown)
  mentionType: MentionType;
  sentimentScore: number;    // 100 positive, 50 neutral, 0 negative (from sentimentLabel)
  sentimentLabel: SentimentLabel;
  confidence: number;        // 0-1 composite
  evidence: string;          // verified span
  groundedBy: 'gazetteer' | 'llm_span_verified';
}

/** A specific product the answer names (not a brand or a category), span-verified. */
export interface DetectedProduct {
  name: string;
  brand: string;
  rank: number;              // 1-based by first appearance among the answer's products
  firstPosition: number;     // char offset of the verified quote
  isTopPick: boolean;        // the answer's single top recommendation
  priceText: string;         // price exactly as quoted ('' if none)
  rating: number;            // stars quoted (0 if none)
  evidence: string;          // verified span
}

export interface GroundedDetectionResult {
  brands: DetectedBrand[];
  products: DetectedProduct[];
  method: 'grounded';
  llmUsed: boolean;
}

const productSchema = z.object({
  kind: z.enum(['product', 'brand', 'business', 'retailer', 'category']).describe(
    'product = a specific sellable item with its own product/model name ("Oura Ring 4", "Sherwin-Williams Duration"); ' +
    'brand = a brand or product line named on its own ("Benjamin Moore", "Nike"); business = a service provider, contractor, ' +
    'agency, clinic or local business; retailer = a store or marketplace ("Home Depot", "Amazon"); category = a generic type ("silicone roof coating")'),
  name: z.string().describe('the product as named in the answer, e.g. "Nature Made Magnesium Glycinate 200 mg"; include model/size words the answer uses'),
  brand: z.string().describe('the company or brand that makes it, never the product name itself ("Henry" for "Henry Tropi-Cool 887", "Sherwin-Williams" for "Emerald Rain Refresh"); empty if unknown'),
  evidence_quote: z.string().describe('a verbatim phrase copied from the answer that names this product'),
  is_top_pick: z.boolean().describe('true only for the ONE product the answer recommends above all others'),
  price_text: z.string().describe('the price the answer states for this product, copied exactly (e.g. "$12.99", "€31,90"); empty if none'),
  rating: z.number().min(0).max(5).describe('star rating the answer states for it; 0 if none'),
});

const llmSchema = z.object({
  brands: z.array(
    z.object({
      name: z.string(),
      is_known: z.boolean().describe('true if this brand was in the provided known-brands list'),
      mentioned: z.boolean(),
      evidence_quote: z.string().describe('a verbatim phrase copied from the answer that mentions this brand; empty if not mentioned'),
      mention_type: z.enum(['named_recommendation', 'passing_reference', 'comparison']),
      sentiment_label: z.enum(['positive', 'negative', 'neutral']).describe(
        'positive only if the answer recommends or praises this brand; negative if it criticises, warns against, ' +
        'or lists drawbacks for it; otherwise neutral'),
    }),
  ),
});

const llmSchemaWithProducts = llmSchema.extend({
  products: z.array(productSchema).max(25),
});

/**
 * Keep only products the answer really names: the quote must be in the text AND contain the name (or
 * its first two words). Deduped by name, ranked by first appearance, the top pick first.
 */
function groundProducts(raw: z.infer<typeof productSchema>[], text: string): DetectedProduct[] {
  const lower = flat(text);
  const out: DetectedProduct[] = [];
  const seenNames = new Set<string>();
  let topTaken = false;
  for (const p of raw) {
    if (p.kind !== 'product') continue;
    // A "product" that is only its brand's name ("Benjamin Moore paints") is the brand, not an item.
    const nameWords = flat(p.name).split(' ');
    const brandWords = new Set(flat(p.brand).split(' ').filter(Boolean));
    const own = nameWords.filter((w) => !brandWords.has(w) && !GENERIC_TAIL.has(w));
    // Without a maker a "product" is a generic tool or type ("carbide scraper"); nothing to track.
    if (!own.length || !p.brand.trim()) continue;
    const ev = flat(p.evidence_quote);
    const idx = ev.length >= 3 ? lower.indexOf(ev) : -1;
    const nameFlat = flat(p.name);
    const head = nameFlat.split(' ').slice(0, 2).join(' ');
    if (idx < 0 || !nameFlat || !(ev.includes(nameFlat) || (head.length >= 3 && ev.includes(head)))) continue;
    const key = normalizeName(p.name) ?? nameFlat;
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    const priceOk = !!p.price_text && lower.includes(flat(p.price_text));
    out.push({
      name: p.name.trim(),
      brand: p.brand.trim(),
      rank: 0,
      firstPosition: idx,
      isTopPick: p.is_top_pick && !topTaken ? (topTaken = true) : false,
      priceText: priceOk ? p.price_text.trim() : '',
      rating: p.rating > 0 && p.rating <= 5 ? p.rating : 0,
      evidence: p.evidence_quote.trim().slice(0, 300),
    });
  }
  out.sort((a, b) => a.firstPosition - b.firstPosition);
  // The top pick leads the ranking even when the answer introduces it after an alternative.
  const top = out.findIndex((p) => p.isTopPick);
  if (top > 0) out.unshift(...out.splice(top, 1));
  out.forEach((p, i) => (p.rank = i + 1));
  return out;
}

const ANALYSIS_MODEL = EXTRACTION_MODEL;

/** Words that turn a brand into a phrase without naming an item ("Benjamin Moore paints"). */
const GENERIC_TAIL = new Set(['paint', 'paints', 'products', 'product', 'range', 'line', 'lines', 'brand', 'series', 'collection', 'supplements', 'supplement', 'shoes', 'coatings', 'coating', 'the', 'and', 'inc', 'llc', 'co']);

const PRODUCTS_RULE =
  `- products: every item the answer names that could be a SPECIFIC product, in the order they first appear, each with a kind. Only kind=product counts: a sellable item with its own product or model name ("Oura Ring 4", "Garmin Forerunner 265"). Classify brands named alone, service businesses and contractors, stores, and generic types with their own kind. Give the brand, a verbatim evidence_quote, the price and star rating only if the answer states them for that product, and is_top_pick for at most one product.\n`;

/**
 * Products only, for re-reading answers stored earlier. The live path gets products from
 * detectGrounded's single call instead.
 */
export async function detectProducts(
  responseText: string,
  meter: { db: Db; workspaceId: string; promptId?: string },
): Promise<DetectedProduct[]> {
  const text = responseText ?? '';
  if (text.trim().length < 50) return [];
  const result = await generateText({
    model: languageModel(ANALYSIS_MODEL),
    providerOptions: gatewayOptions({ feature: 'prompt-tracking-detection', workspaceId: meter.workspaceId }),
    output: Output.object({ schema: z.object({ products: z.array(productSchema).max(25) }) }),
    temperature: 0.1,
    prompt:
      `List the products an AI assistant's answer names.\n\nRULES:\n` + PRODUCTS_RULE +
      `- Copy every evidence_quote verbatim from the answer. If there are no specific products, return an empty list.\n\n` +
      `ANSWER:\n"""\n${text.slice(0, 12000)}\n"""`,
  });
  const orgId = await getOrgIdFromWorkspace(meter.db, meter.workspaceId);
  if (orgId) {
    await recordModelUsage(meter.db, result, {
      organization_id: orgId, workspace_id: meter.workspaceId, feature: 'prompt-tracking-detection',
      action_type: 'chat-completion', model: ANALYSIS_MODEL, request_metadata: { prompt_id: meter.promptId ?? null },
    });
  }
  return groundProducts(result.output.products, text);
}

/** Normalize text for substring grounding checks (lowercase, collapse whitespace). */
function flat(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Count whole-word occurrences of `needle` in `haystackLower`; return [count, firstIndex]. */
function countOccurrences(haystackLower: string, needle: string): [number, number] {
  const n = needle.toLowerCase().trim();
  if (!n) return [0, -1];
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Not inside a longer word, while still matching names that contain punctuation.
  const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'gi');
  let count = 0;
  let first = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(haystackLower)) !== null) {
    if (first === -1) first = m.index;
    count++;
    if (count > 1000) break;
  }
  return [count, first];
}

/** The per-mention sentiment score, derived from the label so the two can never disagree. */
function labelToScore(label: SentimentLabel): number {
  if (label === 'positive') return 100;
  if (label === 'negative') return 0;
  return 50;
}

/**
 * Detect brands and sentiment in an AI answer.
 * @param knownBrands own and competitor brands with their name aliases
 */
export async function detectGrounded(
  responseText: string,
  knownBrands: KnownBrandInput[],
  /**
   * Where to bill this call. Optional only so the analysis stays testable without a database; in
   * production it is always passed, since this is the largest recurring LLM cost on the platform.
   */
  meter?: { db: Db; workspaceId: string; promptId?: string; executionModel?: string },
  /** Also list the specific products the answer names (Shopping workspaces only: it costs output tokens). */
  opts: { extractProducts?: boolean } = {},
): Promise<GroundedDetectionResult> {
  const text = responseText ?? '';
  const lower = flat(text);

  // Keyed by normalized canonical name.
  const gazetteer = new Map<string, DetectedBrand>();
  for (const kb of knownBrands) {
    let total = 0;
    let firstIdx = Number.MAX_SAFE_INTEGER;
    let evidence = '';
    for (const alias of kb.nameAliases) {
      const [count, idx] = countOccurrences(lower, alias);
      if (count > 0) {
        total += count;
        if (idx >= 0 && idx < firstIdx) {
          firstIdx = idx;
          evidence = text.slice(Math.max(0, idx - 40), idx + alias.length + 60).trim();
        }
      }
    }
    if (total > 0) {
      const key = normalizeName(kb.name) ?? kb.name.toLowerCase();
      gazetteer.set(key, {
        name: kb.name,
        isKnown: true,
        isPrimary: kb.isPrimary,
        mentionCount: total,
        rank: 0,
        firstPosition: firstIdx === Number.MAX_SAFE_INTEGER ? 0 : firstIdx,
        mentionType: 'passing_reference',
        sentimentScore: 50,
        sentimentLabel: 'neutral',
        confidence: 0.99,
        evidence,
        groundedBy: 'gazetteer',
      });
    }
  }

  let llmUsed = false;
  const products: DetectedProduct[] = [];
  if (text.trim().length >= 50) {
    try {
      const knownList = knownBrands.map((b) => b.name).join(', ') || '(none configured)';
      const result = await generateText({
        model: languageModel(ANALYSIS_MODEL),
        providerOptions: gatewayOptions({ feature: 'prompt-tracking-detection', workspaceId: meter?.workspaceId }),
        output: Output.object({ schema: opts.extractProducts ? llmSchemaWithProducts : llmSchema }),
        temperature: 0.1,
        prompt:
          `You are analyzing an AI assistant's answer to extract brand mentions and sentiment.\n\n` +
          `KNOWN BRANDS to check (mark is_known=true for these): ${knownList}\n\n` +
          `RULES:\n` +
          `- A brand is "mentioned" ONLY if its name literally appears in the answer. Copy a verbatim evidence_quote from the answer for every mentioned brand. If you cannot quote it, set mentioned=false.\n` +
          `- Also report any OTHER brands/companies/products mentioned (is_known=false) with a verbatim evidence_quote.\n` +
          `- sentiment_label: positive ONLY if the answer recommends or praises the brand; negative if it criticises, warns against, or lists drawbacks for it; otherwise neutral (the DEFAULT). A plain factual or listed mention is neutral. Do not inflate.\n` +
          `- mention_type: named_recommendation (explicitly recommended/top pick), comparison (compared vs others), or passing_reference.\n` +
          (opts.extractProducts ? PRODUCTS_RULE : '') +
          `\n` +
          `ANSWER:\n"""\n${text.slice(0, 12000)}\n"""`,
      });
      const object = result.output as z.infer<typeof llmSchemaWithProducts>;
      llmUsed = true;

      if (opts.extractProducts) products.push(...groundProducts(object.products ?? [], text));

      if (meter) {
        const orgId = await getOrgIdFromWorkspace(meter.db, meter.workspaceId);
        if (orgId) {
          await recordModelUsage(meter.db, result, {
            organization_id: orgId,
            workspace_id: meter.workspaceId,
            feature: 'prompt-tracking-detection',
            action_type: 'chat-completion',
            model: ANALYSIS_MODEL,
            request_metadata: { prompt_id: meter.promptId ?? null, platform: meter.executionModel ?? null },
          });
        }
      }

      for (const b of object.brands) {
        if (!b.mentioned) continue;
        const ev = flat(b.evidence_quote);
        const grounded = ev.length >= 3 && lower.includes(ev);
        const key = normalizeName(b.name) ?? b.name.toLowerCase();

        if (gazetteer.has(key)) {
          // Already found by name: the model adds only sentiment and mention type.
          const existing = gazetteer.get(key)!;
          existing.mentionType = b.mention_type;
          existing.sentimentLabel = b.sentiment_label;
          existing.sentimentScore = labelToScore(b.sentiment_label);
          continue;
        }

        // A brand only the model found must have a quote that is really in the text.
        if (!grounded) continue;
        const [count, idx] = countOccurrences(lower, b.name);
        gazetteer.set(key, {
          name: b.name,
          isKnown: false,
          isPrimary: false,
          mentionCount: Math.max(1, count),
          rank: 0,
          firstPosition: idx >= 0 ? idx : 0,
          mentionType: b.mention_type,
          sentimentScore: labelToScore(b.sentiment_label),
          sentimentLabel: b.sentiment_label,
          confidence: 0.8,
          evidence: b.evidence_quote,
          groundedBy: 'llm_span_verified',
        });
      }
    } catch (e) {
      // LLM failure is non-fatal: known brands are still grounded by the gazetteer.
      log.warn('grounded-detector: LLM step failed, using known brands only', {
        workspace_id: meter?.workspaceId ?? null,
        error: errorMessage(e),
      });
    }
  }

  const brands = Array.from(gazetteer.values()).sort((a, b) => a.firstPosition - b.firstPosition);
  brands.forEach((b, i) => (b.rank = i + 1));

  return { brands, products, method: 'grounded', llmUsed };
}
