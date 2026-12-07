/**
 * The model calls behind Brand Brain, all small and structured: draftItems (text -> items in the right
 * sections), judgeOverlaps (does a statement repeat, contradict or add to a close one?) and
 * draftPriorities (free-form focus lines -> dated strategy priorities). One cheap model (Claude Haiku
 * by default, BRAIN_MODEL to change), metered as free platform upkeep.
 */
import { generateText, Output } from 'ai';
import { z } from 'zod';
import type { Db } from '@/lib/supabase/db';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import { BRAIN_SECTIONS, SECTION_GUIDE, type BrainSection, type StrategySteer } from './types';
import type { DraftItem } from './items';
import { utcDay } from '@/lib/dates/utc';

const MODEL = process.env.BRAIN_MODEL ?? 'anthropic/claude-haiku-4.5';
const MAX_TEXT = 60_000;

const sectionsGuide = BRAIN_SECTIONS.map((s) => `- ${s}: ${SECTION_GUIDE[s]}`).join('\n');

async function call<T>(db: Db, workspaceId: string, action: string, args: { schema: z.ZodType<T>; instructions: string; prompt: string }): Promise<T> {
  const result = await generateText({
    model: languageModel(MODEL),
    providerOptions: gatewayOptions({ feature: 'brand-brain', workspaceId }),
    output: Output.object({ schema: args.schema }),
    instructions: args.instructions,
    prompt: args.prompt,
  });
  await recordModelUsage(db, result, { workspace_id: workspaceId, feature: 'brand-brain', action_type: action, model: MODEL });
  return result.output;
}

const Drafted = z.object({
  items: z.array(z.object({
    section: z.enum(BRAIN_SECTIONS),
    kind: z.enum(['fact', 'guideline']),
    group: z.string().describe('A short heading for items that belong together, e.g. "Plans and pricing", "Integrations", "Who it is for"'),
    content: z.string().describe('One self-contained statement, specific, in plain words'),
    quote: z.string().describe('The exact words from the source it rests on, under 200 characters'),
    replaces: z.string().describe('The id (like k12) of the ALREADY KNOWN item this one replaces, because it disagrees with it or is a fuller or newer version of the same thing; else empty'),
  })),
});

/** What the workspace already knows, shown to the model so it adds only what is new. */
export interface KnownItem { id: string; section: string | null; group: string | null; content: string }

const KNOWN_BUDGET = 16_000;

function knownBlock(known: KnownItem[]): { text: string; ref: Map<string, string> } {
  const ref = new Map<string, string>();
  if (!known.length) return { text: 'Nothing yet.', ref };
  const lines: string[] = [];
  let used = 0;
  const bySection = new Map<string, KnownItem[]>();
  for (const k of known) bySection.set(k.section ?? 'personal', [...(bySection.get(k.section ?? 'personal') ?? []), k]);
  let n = 0;
  for (const [section, list] of bySection) {
    const groups = [...new Set(list.map((k) => k.group).filter(Boolean))];
    lines.push(`[${section}]${groups.length ? ` groups: ${groups.join(', ')}` : ''}`);
    for (const k of list) {
      const id = `k${++n}`;
      const line = `${id}: ${k.content}`;
      if (used + line.length > KNOWN_BUDGET) break;
      ref.set(id, k.id);
      lines.push(line);
      used += line.length;
    }
  }
  return { text: lines.join('\n'), ref };
}

const DRAFT_SYSTEM = `You turn material about a business into a knowledge base its AI agents work from.

Sections:
${sectionsGuide}

Rules:
- One statement per item, self-contained (name the product or plan; never "it" or "this").
- Only what the text actually says. Never infer, round, or add numbers that are not there.
- Keep specifics: prices, limits, names of integrations, customer types, exact spellings.
- A plain description of a capability goes to products; a claim that the business is better or different goes to company.
- Voice items are instructions for writing ("Spell it Sourceloop, one word"). Do not return strategy items unless asked.
- Skip marketing fluff, navigation text, cookie banners, testimonials without facts, and anything about the website itself.
- ALREADY KNOWN lists what the team has. Never return something it already says, even in other words or with a detail missing; return a new item only for genuinely new information.
- Merge facts about the same thing into one item: one item per plan with all its limits ("Essential: $49 a month, 1 website, 30,000 page views, 1 user, 12 months of data"), one item per list ("Chat integrations: Intercom, Drift, Crisp, Tidio").
- If a known item is about the same thing and the source changes it or adds to it, return ONE item that is the complete, corrected version and put the known item's id in replaces. Never return a second item about the same thing without replaces.
- replaces is only for the same thing (the same plan, the same list, the same claim). A different plan, product or list is a new item with replaces empty.
- Audience is often said in passing (hero lines, industry pages, "built for", named customer types, company sizes, roles): capture who it serves and who it does not.
- Customer counts, revenue figures, awards, countries served and other proof points are company facts (group "Proof points"), never pricing.
- Groups: use the section's existing group names wherever they fit. Only start a new group when nothing fits, and keep a section to a handful of broad groups (e.g. "Capabilities", "Plans and pricing", "Integrations"), never one group per item.
- Prefer fewer, fuller items over many thin ones.
- Write in the language of the source. Never use em dashes.`;

/** Items drafted from text. `focus` narrows to one section (e.g. strategy from a planning doc). */
export async function draftItems(
  db: Db,
  workspaceId: string,
  { text, brand, from, focus, max = 40, known = [] }: { text: string; brand?: string | null; from: string; focus?: BrainSection; max?: number; known?: KnownItem[] },
): Promise<DraftItem[]> {
  const body = text.slice(0, MAX_TEXT).trim();
  if (body.split(/\s+/).length < 25) return [];
  const { text: knownText, ref } = knownBlock(known);
  const out = await call(db, workspaceId, 'draft-items', {
    schema: Drafted,
    instructions: DRAFT_SYSTEM,
    prompt: `Business: ${brand ?? 'unknown'}\n\nALREADY KNOWN:\n${knownText}\n\nSource: ${from}\n${focus ? `Only return ${focus} items.\n` : ''}At most ${max} new items.\n\n---\n${body}`,
  });
  return out.items.slice(0, max)
    // Priorities come from people (the Strategy box, chat, a plan they upload for it), never from
    // marketing copy that happens to sound like one.
    .filter((i) => (focus ? i.section === focus : i.section !== 'strategy'))
    .map((i) => ({
      section: i.section, kind: i.kind, group: i.group || null, content: i.content,
      source_ref: i.quote ? { quote: i.quote.slice(0, 240) } : undefined,
      replaces: (i.replaces && ref.get(i.replaces.trim())) || null,
    }));
}

const Judged = z.object({ verdicts: z.array(z.enum(['same', 'conflict', 'different'])) });

/** For each pair: same (says the same thing), conflict (cannot both be true), different (both can stand). */
export async function judgeOverlaps(db: Db, workspaceId: string, pairs: { candidate: string; existing: string }[]): Promise<('same' | 'conflict' | 'different')[]> {
  if (!pairs.length) return [];
  try {
    const out = await call(db, workspaceId, 'judge-overlaps', {
      schema: Judged,
      instructions: 'For each numbered pair of statements about one business, answer: "same" if they say the same thing, "conflict" if they cannot both be true (a different price, limit, name, number or rule), "different" if both can be true together. Return one verdict per pair, in order.',
      prompt: pairs.map((p, i) => `${i + 1}. NEW: ${p.candidate}\n   KNOWN: ${p.existing}`).join('\n'),
    });
    return pairs.map((_, i) => out.verdicts[i] ?? 'different');
  } catch {
    // Unjudged is stored as new, never dropped: a duplicate is cheaper than a lost fact.
    return pairs.map(() => 'different');
  }
}

const Priorities = z.object({
  priorities: z.array(z.object({
    content: z.string().describe('One priority, as a clear instruction or statement of focus'),
    steers: z.array(z.enum(['recommendations', 'content'])).describe('recommendations: what work to suggest; content: topics, angles and calls to action'),
    review_in_days: z.number().int().describe('When to ask whether it still holds: the stated end date if any, else 90'),
  })),
});

/** A few free-form lines about current focus, split into separate priorities with review dates. */
export async function draftPriorities(db: Db, workspaceId: string, text: string, today = new Date()): Promise<DraftItem[]> {
  const out = await call(db, workspaceId, 'draft-priorities', {
    schema: Priorities,
    instructions: `Split what a marketing team wrote about their current focus into separate priorities, most important first. Keep their specifics and wording. Today is ${utcDay(today)}; turn relative dates ("this quarter", "on 1 October") into review_in_days. Never use em dashes.`,
    prompt: text.slice(0, 8000),
  });
  return out.priorities.slice(0, 12).map((p) => ({
    section: 'strategy' as const,
    kind: 'guideline' as const,
    content: p.content,
    steers: (p.steers.length ? p.steers : ['recommendations', 'content']) as StrategySteer[],
    review_at: utcDay(today.getTime() + Math.min(Math.max(p.review_in_days, 7), 365) * 86_400_000),
    fact_check: false,
    source_ref: { quote: text.slice(0, 240) },
    group: null,
  }));
}

const Profile = z.object({
  about_the_brand: z.string().describe('The company overview: 2 to 4 short plain paragraphs. What it is, who it serves, what it does, what sets it apart. No headings, no marketing fluff, only what the pages support.'),
  writing_style: z.string().describe('How the brand writes, as guidance for a writer: tone, formality, sentence length, vocabulary, point of view. 3 to 5 sentences.'),
  image_style_guide: z.string().describe('Art direction for article cover images that fit this brand: mood, style (photo, 3D, flat illustration...), palette use, what to avoid. 2 to 3 sentences.'),
});

/**
 * The profile a new workspace starts with, from its own key pages: the Company overview, the voice
 * description and cover-image art direction. Only for fields nobody has written yet.
 */
export async function draftProfile(db: Db, workspaceId: string, input: { brand: string | null; url: string; pages: { url: string; text: string }[]; branding?: unknown }): Promise<z.infer<typeof Profile>> {
  const text = input.pages.map((p) => `### ${p.url}\n${p.text}`).join('\n\n').slice(0, MAX_TEXT);
  return call(db, workspaceId, 'draft-profile', {
    schema: Profile,
    instructions: 'You write the starting brand profile for a business from its own website. Plain, specific, factual; never invent claims, numbers or customers the pages do not state. Never use em dashes.',
    prompt: `Business: ${input.brand ?? 'unknown'} (${input.url})\n${input.branding ? `Visual branding detected on the site (colours, fonts, logo): ${JSON.stringify(input.branding).slice(0, 2000)}\n` : ''}\nIts pages:\n\n${text}`,
  });
}
