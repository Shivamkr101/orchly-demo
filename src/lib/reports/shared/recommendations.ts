/**
 * The recommendations slides of a shared report: content ideas seeded from real demand (tracked
 * prompts and AI fan-out questions where the brand is barely visible), cited pages that skip the
 * brand, the mention gap, and community threads worth joining.
 */
import { queryPipe } from '@/lib/tinybird/query';
import type { ContentIdea, ReportData } from '../report-data';
import type { CitedUrl } from './citations';
import type { ReportContext } from './context';
import type { PromptResult } from './queries';
import { bareHost } from '@/lib/url';

/** Below this share of answers naming the brand, a prompt is worth writing for. */
const LOW_VISIBILITY = 30;

interface FanoutRow { query_text: string | null; times_used: number | null; visibility_score: number | null }

/** The content format a question asks for, from its wording. */
function inferFormat(text: string): string {
  const t = (text || '').toLowerCase();
  if (/\bvs\.?\b|\bversus\b|\bcompare|comparison\b/.test(t)) return 'Comparison';
  if (/\bbest\b|\btop\s*\d|\d+\s+(tools?|software|apps?|options?|alternatives?|platforms?)\b/.test(t)) return 'Listicle';
  if (/\balternativ/.test(t)) return 'Alternatives list';
  if (/\bhow to\b|\bhow do\b|\bguide\b|\btutorial\b|\bstep|\bset ?up\b/.test(t)) return 'How-to guide';
  if (/\breview\b|\bworth it\b|\bpros and cons\b/.test(t)) return 'Review';
  if (/\bpricing\b|\bcost\b|\bprice\b/.test(t)) return 'Pricing guide';
  if (/\bwhat is\b|\bwhat are\b|\bwhy\b|\bmeaning\b|\bdefinition\b|\bexplained\b/.test(t)) return 'Explainer';
  return 'Guide';
}

/** Fan-out text can carry scraped table markup after the question; keep the question, cut long. */
function cleanIdea(t: string): string {
  let s = (t || '').split(/\s+Table_title|\s+Table_content|\s*\|\s*/i)[0].trim();
  if (s.length > 90) s = s.slice(0, 90).trim() + '…';
  return s;
}

const lowVisibility = (prompts: PromptResult[]) => prompts
  .filter((p) => p.totalExecutions > 0 && (p.avgVisibility < LOW_VISIBILITY || !p.isMentioned))
  .sort((a, b) => b.totalExecutions - a.totalExecutions);

async function contentIdeas(ctx: ReportContext, prompts: PromptResult[]): Promise<ContentIdea[]> {
  const seen = new Set<string>();
  const idea = (raw: string, source: ContentIdea['source'], metric: string): ContentIdea | null => {
    const text = cleanIdea(raw);
    const key = text.toLowerCase();
    if (!text || key.length < 6 || seen.has(key)) return null;
    seen.add(key);
    return { idea: text, format: inferFormat(text), source, metric };
  };
  const present = (x: ContentIdea | null): x is ContentIdea => !!x;

  const fromPrompts = lowVisibility(prompts)
    .map((p) => idea(p.query, 'prompt', `${Math.round(p.avgVisibility)}% visible`))
    .filter(present)
    .slice(0, 5);

  let fanouts: FanoutRow[] = [];
  try {
    fanouts = await queryPipe<FanoutRow>('fanout_by_query', {
      workspace_id: ctx.workspaceId, date_from: ctx.startDate, date_to: ctx.endDate, limit: 100,
      ...(ctx.ownBrandId ? { brand_id: ctx.ownBrandId } : {}),
    });
  } catch (e) {
    ctx.log.warn('shared report: fan-out content ideas failed', { error: e instanceof Error ? e.message : String(e) });
  }
  const fromFanouts = (fanouts || [])
    .filter((q) => (q.times_used || 0) >= 2 && (q.visibility_score || 0) < LOW_VISIBILITY && (q.query_text || '').trim().length > 6)
    .sort((a, b) => (b.times_used || 0) - (a.times_used || 0))
    .map((q) => idea(q.query_text ?? '', 'fanout', `${q.times_used}× asked`))
    .filter(present)
    .slice(0, 5);

  // Interleaved so the slide shows both signals. Cited pages are not seeds: their titles are usually
  // the site's own name, not a content angle.
  const out: ContentIdea[] = [];
  for (let i = 0; i < 6; i++) {
    if (fromPrompts[i]) out.push(fromPrompts[i]);
    if (fromFanouts[i]) out.push(fromFanouts[i]);
  }
  return out;
}

/**
 * High-citation external sources where the brand is absent, flagged when the source is a tracked
 * competitor's own site. Scanned "not mentioned" pages are preferred; when scanning is sparse, the
 * top sources of unknown status stand in so the slide still says something.
 */
function mentionGap(ctx: ReportContext, urls: CitedUrl[]) {
  const competitorByDomain = new Map<string, string | null>();
  for (const c of ctx.competitors) if (c.domain) competitorByDomain.set(bareHost(c.domain) ?? c.domain, c.name);
  const candidates = urls
    .filter((c) => c.count >= 2)
    .map((c) => {
      const competitorName = competitorByDomain.get(bareHost(c.domain) ?? '') || null;
      return { url: c.url, domain: c.domain, count: c.count, brandMentioned: c.brand_mentioned, competitorOwned: !!competitorName, competitorName };
    });
  const confirmed = candidates.filter((c) => c.brandMentioned === false);
  // The whole set, not only the rows shown, so the headline totals are honest.
  const universe = (confirmed.length >= 5 ? confirmed : candidates.filter((c) => c.brandMentioned !== true))
    .sort((a, b) => b.count - a.count);
  return {
    mentionGap: universe.slice(0, 8),
    mentionGapSummary: {
      sources: universe.length,
      citations: universe.reduce((s, c) => s + (c.count || 0), 0),
      competitorSources: universe.filter((c) => c.competitorOwned).length,
    },
  };
}

export async function recommendationsOf(ctx: ReportContext, prompts: PromptResult[], urls: CitedUrl[]): Promise<{
  recommendations: NonNullable<ReportData['recommendations']>;
  mentionGap: NonNullable<ReportData['mentionGap']>;
  mentionGapSummary: NonNullable<ReportData['mentionGapSummary']>;
}> {
  // Rows arrive aggregated per URL; the map keeps the last row for a URL listed twice.
  const byUrl = new Map(urls.map((c) => [c.url, c]));
  const unique = [...byUrl.values()];
  const citationOpportunities = unique
    .filter((c) => c.brand_mentioned === false && c.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map((c) => ({ url: c.url, domain: c.domain, count: c.count, brandMentioned: c.brand_mentioned }));
  const communityOpportunities = unique
    .filter((c) => { const d = c.domain?.toLowerCase() || ''; return d.includes('reddit.com') || d.includes('linkedin.com'); })
    .map((c) => ({ url: c.url, domain: c.domain, count: c.count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  return {
    recommendations: {
      contentOpportunities: lowVisibility(prompts).slice(0, 10),
      contentIdeas: await contentIdeas(ctx, prompts),
      citationOpportunities,
      communityOpportunities,
    },
    ...mentionGap(ctx, unique),
  };
}
