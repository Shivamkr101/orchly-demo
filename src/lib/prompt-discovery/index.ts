/**
 * Prompt discovery, end to end (request shape in types.ts). Nothing is saved here; save.ts does that
 * when someone chooses prompts. `onProgress` reports each step in plain language.
 */

import { randomUUID } from 'crypto';
import { loadBrandContext } from './context';
import { EvidencePool, evidenceForPrompt, gatherWorkspaceEvidence, researchTopics } from './evidence';
import { suggestTopics, writePrompts } from './generate';
import { planSlots, type Slot } from './plan';
import { brandMatcher, NEAR_DUPLICATE, normPrompt, similarity } from './text';
import {
  INTENTS,
  type DiscoveredPrompt,
  type DiscoveredTopic,
  type DiscoveryProgress,
  type DiscoveryRequest,
  type DiscoveryResult,
  type Evidence,
  type IntentMix,
  type Market,
} from './types';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';

export * from './types';

const DEFAULTS = {
  count: 20,
  brandedShare: 0.2,
  intentMix: { informational: 0.15, commercial: 0.7, transactional: 0.15 } as IntentMix,
  topicCount: 4,
  maxCount: 100,
};

function normalizeMarkets(markets: Market[] | undefined, fallback: { country: string | null; language: string | null }): Market[] {
  const clean = (markets ?? [])
    .map((m) => ({ country: String(m.country || '').trim().toUpperCase(), language: String(m.language || 'en').trim().toLowerCase().slice(0, 2) }))
    .filter((m) => /^[A-Z]{2}$/.test(m.country));
  const unique = clean.filter((m, i) => clean.findIndex((x) => x.country === m.country && x.language === m.language) === i);
  if (unique.length) return unique.slice(0, 5);
  const country = (fallback.country || 'US').toUpperCase().slice(0, 2);
  const language = (fallback.language || 'en').toLowerCase().slice(0, 2);
  return [{ country: /^[A-Z]{2}$/.test(country) ? country : 'US', language }];
}

function normalizeMix(mix: Partial<IntentMix> | undefined): IntentMix {
  const m = { ...DEFAULTS.intentMix, ...(mix ?? {}) };
  const total = INTENTS.reduce((a, i) => a + Math.max(0, Number(m[i]) || 0), 0);
  if (total <= 0) return DEFAULTS.intentMix;
  return { informational: Math.max(0, m.informational) / total, commercial: Math.max(0, m.commercial) / total, transactional: Math.max(0, m.transactional) / total };
}

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', nl: 'Dutch', pt: 'Portuguese', sv: 'Swedish', ja: 'Japanese', hi: 'Hindi', ar: 'Arabic', id: 'Indonesian', pl: 'Polish', da: 'Danish', no: 'Norwegian', fi: 'Finnish', tr: 'Turkish', ko: 'Korean', zh: 'Chinese' };
const languageName = (code: string) => LANGUAGE_NAMES[code] ?? code;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Evidence whose words overlap a topic's name, for topics a person chose (no model assigned them). */
function matchByWords(topic: string, items: Evidence[]): Evidence[] {
  const words = normPrompt(topic).split(' ').filter((w) => w.length >= 4);
  if (!words.length) return [];
  return items.filter((e) => {
    const text = ` ${normPrompt(e.text)} `;
    return words.some((w) => text.includes(` ${w}`));
  });
}

/**
 *   1. brand context          context.ts   parallel reads, no AI
 *   2. the workspace's data   evidence.ts  Search Console (synced, or live), Bing, AI fan-outs, Reddit
 *   3. topics                 generate.ts  given, or suggested from context + questions
 *   4. the open web           evidence.ts  per topic: Reddit threads and Google's People Also Ask
 *   5. slots                  plan.ts      exact branded share and intent mix, by arithmetic
 *   6. prompts                generate.ts  one call per market and topic, in parallel, each seeing its
 *                                          topic's real questions first, with a spare per slot
 *   7. check and balance      here         branding re-checked with the database's rule, near-duplicates
 *                                          dropped, slots filled preferring prompts from real questions
 */
export async function runDiscovery(
  db: Db,
  req: DiscoveryRequest,
  onProgress: (p: DiscoveryProgress) => void = () => {},
): Promise<DiscoveryResult> {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const lap = (k: string, from: number) => { timings[k] = Date.now() - from; };

  // 1 + 2: context and the workspace's own data (in parallel when markets are known)
  onProgress({ stage: 'context', message: 'Reading your brand' });
  const ctxP = loadBrandContext(db, req.workspaceId, req.siteContent, req.brand);
  const early = req.markets?.length ? normalizeMarkets(req.markets, { country: null, language: null }) : null;
  const pool = new EvidencePool();
  const evP = early ? gatherWorkspaceEvidence(db, req.workspaceId, early, pool) : null;
  const ctx = await ctxP;
  lap('context', t0);
  const known = [
    ctx.competitors.length ? plural(ctx.competitors.length, 'competitor') : '',
    ctx.existingTopics.length ? plural(ctx.existingTopics.length, 'topic') + ' you track' : '',
  ].filter(Boolean).join(' and ');
  onProgress({ stage: 'context', message: `Read ${ctx.brandName ? `${ctx.brandName}'s profile` : 'your website'}${known ? `, ${known}` : ''}` });
  const markets = early ?? normalizeMarkets(undefined, ctx.primaryMarket);
  onProgress({ stage: 'sources', message: 'Looking for real questions in your data' });
  const tEv = Date.now();
  await (evP ?? gatherWorkspaceEvidence(db, req.workspaceId, markets, pool));
  lap('evidence', early ? t0 : tEv);
  const src = pool.sources;
  onProgress(src.gsc.used
    ? { stage: 'sources', source: 'gsc', count: src.gsc.count, message: `Found ${plural(src.gsc.count, 'question-style search', 'question-style searches')} in Search Console` }
    : { stage: 'sources', source: 'gsc', count: 0, message: `Search Console: ${src.gsc.note ?? 'nothing yet'}` });
  if (src.bing.used) onProgress({ stage: 'sources', source: 'bing', count: src.bing.count, message: `Found ${plural(src.bing.count, 'search', 'searches')} in Bing` });
  if (src.fanout.used) onProgress({ stage: 'sources', source: 'fanout', count: src.fanout.count, message: `Found ${plural(src.fanout.count, 'search', 'searches')} AI assistants ran for your tracked prompts` });
  if (src.reddit.used) onProgress({ stage: 'sources', source: 'reddit', count: src.reddit.count, message: `Found ${plural(src.reddit.count, 'question')} in your Reddit listening` });
  const shortlist = evidenceForPrompt(pool.items);

  const brandedShare = Math.min(1, Math.max(0, req.brandedShare ?? DEFAULTS.brandedShare));
  const intentMix = normalizeMix(req.intentMix);
  // A count someone chose is honoured (review shows how many the plan has room for, and saving
  // enforces it). The default shrinks to fit the room left, so onboarding never over-suggests.
  const count = req.count != null
    ? Math.min(DEFAULTS.maxCount, Math.max(1, Math.round(req.count)))
    : ctx.remaining ? Math.min(DEFAULTS.count, ctx.remaining) : DEFAULTS.count;

  // 3: topics
  const tTopics = Date.now();
  const byName = new Map(ctx.existingTopics.map((t) => [t.name.trim().toLowerCase(), t]));
  const byId = new Map(ctx.existingTopics.map((t) => [t.id, t]));
  const topicEvidence = new Map<string, Evidence[]>();
  const phrases = new Map<string, string[]>();
  let topics: DiscoveredTopic[];
  let personas = (req.personas ?? []).map((p) => p.trim()).filter(Boolean).slice(0, 6);
  const given = (req.topics ?? []).filter((t) => t.id || t.name?.trim());
  if (given.length) {
    topics = given.map((t) => {
      const hit = (t.id && byId.get(t.id)) || byName.get(t.name.trim().toLowerCase());
      const name = hit?.name ?? t.name.trim();
      const ev = matchByWords(name, pool.items);
      topicEvidence.set(name, ev);
      return { id: hit?.id, name, existing: !!hit, demand: Math.round(ev.reduce((a, e) => a + e.weight, 0)), questions: ev.length };
    });
  } else {
    onProgress({ stage: 'topics', message: pool.items.length ? `Grouping ${plural(pool.items.length, 'real question')} into topics` : 'Choosing topics from what you sell' });
    const out = await suggestTopics(db, req.workspaceId, ctx, shortlist, {
      count: Math.min(8, Math.max(1, req.topicCount ?? DEFAULTS.topicCount)),
      context: req.context,
      language: languageName(markets[0].language),
    });
    topics = out.topics.map((t) => {
      const hit = byName.get(t.name.trim().toLowerCase());
      const name = hit?.name ?? t.name.trim();
      const ev = t.evidence.map((n) => shortlist[n - 1]).filter(Boolean);
      topicEvidence.set(name, ev);
      phrases.set(name, (t.search_phrases ?? []).filter(Boolean).slice(0, 2));
      return { id: hit?.id, name, existing: !!hit, demand: Math.round(ev.reduce((a, e) => a + e.weight, 0)), questions: ev.length, why: t.why };
    });
    if (!personas.length) personas = out.personas.slice(0, 4);
  }
  lap('topics', tTopics);
  if (topics.length) onProgress({ stage: 'topics', count: topics.length, message: `Picked ${plural(topics.length, 'topic')}: ${topics.map((t) => t.name).join(', ')}` });

  const base: Omit<DiscoveryResult, 'prompts' | 'shortBy'> = {
    topics,
    personas,
    markets,
    sources: pool.sources,
    settings: { count, brandedShare, intentMix },
    allowedModels: ctx.allowedModels,
    remaining: ctx.remaining,
    timingsMs: timings,
  };
  if (req.stage === 'topics' || !topics.length) {
    timings.total = Date.now() - t0;
    onProgress({ stage: 'done', message: 'Topics ready' });
    return { ...base, prompts: [], shortBy: 0 };
  }

  // 4: the open web, per topic and market
  const tWeb = Date.now();
  onProgress({ stage: 'research', message: `Searching Reddit and Google for ${plural(topics.length, 'topic')}` });
  const research = await Promise.all(
    markets.map((market) =>
      researchTopics(db, req.workspaceId, market, topics.map((t) => ({ topic: t.name, phrases: phrases.get(t.name) ?? [] })), pool)
        .then((byTopic) => ({ market, byTopic })),
    ),
  );
  lap('research', tWeb);
  const webLine = [src.reddit.used ? plural(src.reddit.count, 'Reddit thread') : '', src.paa.used ? plural(src.paa.count, 'Google question') : ''].filter(Boolean).join(' and ');
  onProgress({ stage: 'research', source: 'reddit', count: src.reddit.count + src.paa.count, message: webLine ? `Found ${webLine}` : 'No extra questions found on the open web' });

  // 5 + 6: slots and prompts
  const slots = planSlots({ count, markets, topics: topics.map((t) => t.name), brandedShare, intentMix });
  const tWrite = Date.now();
  const chunks = markets.flatMap((market) => topics.map((t) => ({ market, topic: t.name, slots: slots.filter((sl) => sl.market === market && sl.topic === t.name) })))
    .filter((c) => c.slots.length);
  // Each chunk reads its own topic's questions first (assigned, then found on the web for its market),
  // then the strongest of everything else, numbered within the chunk.
  const chunkEvidence = chunks.map(({ market, topic }) => {
    const mine = [...(topicEvidence.get(topic) ?? []), ...(research.find((r) => r.market === market)?.byTopic.get(topic) ?? [])];
    const ids = new Set(mine.map((e) => e.id));
    return [...mine.slice(0, 80), ...evidenceForPrompt(pool.items.filter((e) => !ids.has(e.id)), 50)];
  });
  onProgress({ stage: 'writing', message: `Writing ${plural(count, 'prompt')} across ${plural(topics.length, 'topic')}` });
  const written = await Promise.all(
    chunks.map(({ market, slots: mine }, i) =>
      writePrompts(db, req.workspaceId, ctx, chunkEvidence[i], {
        slots: mine, market: { country: market.country, language: languageName(market.language) }, personas, context: req.context, avoid: ctx.existingPrompts,
      }).then((r) => {
        onProgress({ stage: 'writing', message: `Wrote prompts for ${mine[0].topic}${markets.length > 1 ? ` (${market.country})` : ''}` });
        return r.prompts.map((p) => ({ ...p, evidenceItem: p.evidence ? chunkEvidence[i][p.evidence - 1] : undefined }));
      }).catch((e) => {
        void log.error(`writing failed for ${market.country} / ${mine[0]?.topic}`, e);
        return [];
      }),
    ),
  );
  lap('write', tWrite);

  // 7: check and balance
  onProgress({ stage: 'checking', message: 'Checking the mix and removing duplicates' });
  const namesBrand = brandMatcher(ctx.brandNames);
  const slotByIndex = new Map<number, Slot>(slots.map((sl) => [sl.index, sl]));
  const topicByName = new Map(topics.map((t) => [t.name, t]));
  const existing = ctx.existingPrompts.map((p) => ({ text: p, norm: normPrompt(p) }));
  const accepted: DiscoveredPrompt[] = [];
  const isDuplicate = (text: string) => {
    const norm = normPrompt(text);
    return existing.some((e) => e.norm === norm || similarity(e.text, text) >= NEAR_DUPLICATE)
      || accepted.some((a) => normPrompt(a.text) === norm || similarity(a.text, text) >= NEAR_DUPLICATE);
  };

  // Candidates grouped by the slot whose labels they actually carry (branding re-checked here).
  const candidates = new Map<number, DiscoveredPrompt[]>();
  for (const item of written.flat()) {
    const slot = slotByIndex.get(item.slot);
    const text = item.text?.trim().replace(/^["']|["']$/g, '');
    if (!slot || !text || text.length < 12) continue;
    const branding = namesBrand(text) ? 'branded' : 'non_branded';
    if (branding !== slot.branding) continue;
    const ev = item.evidenceItem;
    const topic = topicByName.get(slot.topic);
    const candidate: DiscoveredPrompt = {
      key: randomUUID(),
      text,
      topic: slot.topic,
      topicId: topic?.id,
      country: slot.market.country,
      language: slot.market.language,
      branding,
      intent: slot.intent,
      persona: item.persona?.trim() || null,
      source: ev ? ev.source : 'ai',
      sourceText: ev?.text,
      sourceWeight: ev && ev.weight > 1 ? Math.round(ev.weight) : undefined,
    };
    if (!candidates.has(slot.index)) candidates.set(slot.index, []);
    candidates.get(slot.index)!.push(candidate);
  }

  let shortBy = 0;
  for (const slot of slots) {
    // Real questions first, then the rest in the order written.
    const list = (candidates.get(slot.index) ?? []).sort((a, b) => Number(b.source !== 'ai') - Number(a.source !== 'ai'));
    let taken = 0;
    for (const c of list) {
      if (taken >= slot.n) break;
      if (isDuplicate(c.text)) continue;
      accepted.push(c);
      taken++;
    }
    shortBy += slot.n - taken;
  }

  timings.total = Date.now() - t0;
  const grounded = accepted.filter((p) => p.source !== 'ai').length;
  onProgress({ stage: 'done', count: accepted.length, message: `${plural(accepted.length, 'prompt')} ready, ${grounded} written from real questions` });
  return { ...base, prompts: accepted, shortBy };
}
