/**
 * Real questions, gathered from every source available. Each source is optional and time-boxed: one
 * that is not connected, empty or slow is reported and skipped, never an error. Round one reads the
 * workspace's own data (Search Console, Bing, AI fan-outs, listened Reddit); round two, per topic
 * (researchTopics), searches the open web plus any source a paid feature registers (topic-sources.ts).
 */

import { queryPipe } from '@/lib/tinybird/query';
import { toAlpha3 } from '@/lib/ga4/country-codes';
import { resolveGscSiteUrl } from '@/lib/gsc/site';
import { getGscConnection, querySearchAnalytics } from '@/lib/gsc/client';
import { getWebData } from '@/lib/web-data';
import { topicEvidenceSources } from './topic-sources';
import type { Evidence, EvidenceSource, Market, SourceReport } from './types';
import { normPrompt, PROMPT_LIKE, promptLikeness } from './text';
import { utcDay } from '@/lib/dates/utc';
import type { Db } from '@/lib/supabase/db';

const DAY = 86_400_000;
const SOURCE_TIMEOUT_MS = 8000;

function timeout<T>(p: Promise<T>, ms = SOURCE_TIMEOUT_MS): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timed out')), ms))]);
}

/**
 * Keeps only queries worth scoring, so a live Search Console call returns hundreds of rows, not
 * tens of thousands: a question opener, a comparison or recommendation word, first person, a "?",
 * or 7+ words. RE2, as the Search Console API requires.
 */
const GSC_PROMPT_REGEX = '(?i)^(how|what|which|who|where|when|why|can|could|do|does|is|are|should|would|will)\\b|\\b(vs|versus|alternatives?|compare|comparison|best|top|recommend|reviews?)\\b|\\b(i|my|we|our)\\b|\\?|^(\\S+\\s+){6,}\\S+';

interface SearchRow { query: string; impressions: number; source: 'gsc' | 'bing' }

const rankSearch = (rows: SearchRow[]) =>
  rows
    .map((r) => ({ ...r, score: promptLikeness(r.query) }))
    .filter((r) => r.score >= PROMPT_LIKE)
    .sort((a, b) => b.score * Math.log(b.impressions + 2) - a.score * Math.log(a.impressions + 2))
    .slice(0, 400);

/**
 * Searches the site appeared for that read like prompts, from the discovery_search_questions pipe.
 * A site connected minutes ago has nothing synced yet, so Search Console is then asked live, with a
 * regex that keeps only prompt-like queries.
 */
async function searchQuestions(db: Db, workspaceId: string, markets: Market[]): Promise<{ rows: SearchRow[]; live: boolean }> {
  const now = Date.now();
  const range = { date_from: utcDay(now - 90 * DAY), date_to: utcDay(now) };
  const countries = markets.map((m) => toAlpha3(m.country).toLowerCase());

  let rows: SearchRow[] = [];
  try {
    rows = await queryPipe<SearchRow>('discovery_search_questions', { workspace_id: workspaceId, ...range, country: countries, limit: 400 });
  } catch {
    // Pipe not deployed yet: score the site's top queries here instead.
    const siteUrl = await resolveGscSiteUrl(db, workspaceId).catch(() => null);
    if (siteUrl) {
      const top = await queryPipe<{ keyword: string; impressions: number }>('gsc_query_page_pairs', {
        workspace_id: workspaceId, site_url: siteUrl, ...range, min_impressions: 1, limit: 5000,
      }).catch(() => []);
      rows = rankSearch(top.map((r) => ({ query: r.keyword, impressions: Number(r.impressions), source: 'gsc' as const })));
    }
  }
  if (rows.length) return { rows, live: false };

  // Nothing synced (a site connected moments ago): ask Search Console directly.
  const connection = await getGscConnection(db, workspaceId).catch(() => null);
  const siteUrl = connection ? await resolveGscSiteUrl(db, workspaceId).catch(() => null) : null;
  if (!connection || !siteUrl) return { rows: [], live: false };
  const live = await querySearchAnalytics(db, connection, {
    siteUrl,
    startDate: range.date_from,
    endDate: range.date_to,
    dimensions: ['query'],
    dataState: 'all',
    filters: [
      { dimension: 'query', operator: 'includingRegex', expression: GSC_PROMPT_REGEX },
      ...(markets.length === 1 ? [{ dimension: 'country', operator: 'equals' as const, expression: countries[0] }] : []),
    ],
    maxRows: 5000,
  });
  return { rows: rankSearch(live.map((r) => ({ query: r.keys[0], impressions: r.impressions, source: 'gsc' as const }))), live: true };
}

/**
 * Searches AI engines ran while answering tracked prompts. Search fragments, not prompts: evidence
 * the writer rewrites, never copies.
 */
async function fanouts(workspaceId: string) {
  const now = Date.now();
  const rows = await queryPipe<{ query_normalized: string; occurrences: number }>('fanouts_top', {
    workspace_id: workspaceId, date_from: utcDay(now - 90 * DAY), date_to: utcDay(now), limit: 300,
  });
  // Engines add search operators ("site:", quoted phrases); those carry no question.
  return rows.filter((r) => r.query_normalized && !/site:|"|\bfiletype:/.test(r.query_normalized));
}

const ASKING = /\?|^(best|which|what|how|any|looking for|recommend|anyone|is there|should i|alternatives?|help)\b/i;

async function listenedReddit(db: Db, workspaceId: string) {
  const { data, error } = await db
    .from('social_listening_threads')
    .select('title, score, num_comments')
    .eq('workspace_id', workspaceId)
    .gte('created_at', new Date(Date.now() - 180 * DAY).toISOString())
    .order('score', { ascending: false })
    .limit(600);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { title: string; score: number | null; num_comments: number | null }[])
    .filter((t) => t.title && ASKING.test(t.title.trim()))
    .slice(0, 150);
}

export type Sources = Record<EvidenceSource, SourceReport>;

function emptySources(): Sources {
  return {
    gsc: { used: false, count: 0 },
    bing: { used: false, count: 0 },
    fanout: { used: false, count: 0 },
    reddit: { used: false, count: 0 },
    paa: { used: false, count: 0 },
    web: { used: false, count: 0 },
  };
}

/** Collects evidence with one id space and no duplicates across both rounds. */
export class EvidencePool {
  items: Evidence[] = [];
  sources: Sources = emptySources();
  private seen = new Set<string>();

  add(e: Omit<Evidence, 'id'>): Evidence | null {
    const key = normPrompt(e.text);
    if (!key || key.length < 8 || this.seen.has(key)) return null;
    this.seen.add(key);
    const item = { ...e, id: `E${this.items.length + 1}` };
    this.items.push(item);
    this.sources[e.source].count++;
    this.sources[e.source].used = true;
    return item;
  }
}

/** Round one: the workspace's own data. */
export async function gatherWorkspaceEvidence(db: Db, workspaceId: string, markets: Market[], pool: EvidencePool): Promise<void> {
  const s = pool.sources;
  const [search, fan, reddit] = await Promise.allSettled([
    timeout(searchQuestions(db, workspaceId, markets), 12_000),
    timeout(fanouts(workspaceId)),
    timeout(listenedReddit(db, workspaceId)),
  ]);

  if (search.status === 'fulfilled') {
    for (const r of search.value.rows) pool.add({ text: r.query, source: r.source, weight: Number(r.impressions) || 0 });
    if (search.value.live && s.gsc.used) s.gsc.note = 'read live from Search Console';
  }
  if (!s.gsc.used) s.gsc.note = search.status === 'rejected' ? 'could not be read right now' : 'not connected, or no question-style searches yet';
  if (!s.bing.used) s.bing.note = 'not connected, or no question-style searches yet';

  if (fan.status === 'fulfilled') for (const r of fan.value) pool.add({ text: r.query_normalized, source: 'fanout', weight: Number(r.occurrences) || 1 });
  if (!s.fanout.used) s.fanout.note = 'no tracked AI answers yet';

  if (reddit.status === 'fulfilled') {
    for (const t of reddit.value) pool.add({ text: t.title.trim(), source: 'reddit', weight: Math.max(1, Number(t.score) || 0) + (Number(t.num_comments) || 0) });
  }
}

/** A Reddit result title without the " : r/sub" and " - Reddit" tails search engines add. */
const cleanRedditTitle = (t: string) => t.replace(/\s*[:|-]\s*r\/\w+.*$/i, '').replace(/\s*[-|]\s*Reddit\s*$/i, '').trim();

async function redditSearch(workspaceId: string, phrase: string, limit = 8): Promise<{ title: string }[]> {
  const web = getWebData();
  const items = await web.search(`site:reddit.com ${phrase}`, { limit }, {
    via: 'usage', workspaceId, feature: 'web-search', meta: { caller: 'prompt-discovery', phrase: phrase.slice(0, 120) },
  });
  return items
    .filter((i) => i.url.includes('reddit.com/r/'))
    .map((i) => ({ title: cleanRedditTitle(i.title) }))
    .filter((i) => i.title.length > 12);
}

export interface TopicResearch {
  topic: string;
  phrases: string[];
}

/**
 * Round two: the open web, per topic, all in parallel. Every workspace gets this, connected or not.
 * Returns the evidence each topic found so the writer can see its own topic's questions first.
 */
export async function researchTopics(
  db: Db,
  workspaceId: string,
  market: Market,
  topics: TopicResearch[],
  pool: EvidencePool,
): Promise<Map<string, Evidence[]>> {
  const byTopic = new Map<string, Evidence[]>();
  const extra = topicEvidenceSources.list();
  let redditFailures = 0;
  const extraFailures = new Map<EvidenceSource, number>();
  await Promise.all(
    topics.map(async ({ topic, phrases }) => {
      const phrase = phrases[0] || topic;
      const found: Evidence[] = [];
      const [reddit, ...others] = await Promise.allSettled([
        timeout(redditSearch(workspaceId, phrase)),
        ...extra.map((src) => timeout(src.questions(db, workspaceId, phrase, market))),
      ]);
      if (reddit.status === 'fulfilled') {
        for (const r of reddit.value) { const e = pool.add({ text: r.title, source: 'reddit', weight: 1 }); if (e) found.push(e); }
      } else redditFailures++;
      others.forEach((result, i) => {
        const { source } = extra[i];
        if (result.status === 'rejected') { extraFailures.set(source, (extraFailures.get(source) ?? 0) + 1); return; }
        for (const q of result.value) { const e = pool.add({ text: q, source, weight: 1 }); if (e) found.push(e); }
      });
      byTopic.set(topic, found);
    }),
  );
  const s = pool.sources;
  if (!s.reddit.used) s.reddit.note = redditFailures ? 'Reddit search unavailable right now' : 'no Reddit threads found';
  for (const src of extra) {
    if (!s[src.source].used) s[src.source].note = extraFailures.get(src.source) ? src.notes.unavailable : src.notes.empty;
  }
  return byTopic;
}

/** A compact list for a model to read: strongest signals first, round-robin across sources. */
export function evidenceForPrompt(items: Evidence[], cap = 160): Evidence[] {
  const bySource = new Map<EvidenceSource, Evidence[]>();
  for (const e of items) {
    if (!bySource.has(e.source)) bySource.set(e.source, []);
    bySource.get(e.source)!.push(e);
  }
  for (const list of bySource.values()) list.sort((a, b) => b.weight - a.weight);
  const out: Evidence[] = [];
  const lists = [...bySource.values()];
  for (let i = 0; out.length < cap && lists.some((l) => i < l.length); i++) {
    for (const l of lists) if (i < l.length && out.length < cap) out.push(l[i]);
  }
  return out;
}
