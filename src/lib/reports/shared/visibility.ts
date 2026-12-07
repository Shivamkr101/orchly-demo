/**
 * The AI visibility half of a shared report, from the workspace's analytics bundle: headline
 * metrics, trend, leaderboard, platforms, top domains, sentiment and topics.
 */
import type { Db } from '@/lib/supabase/db';
import { queryPipe } from '@/lib/tinybird/query';
import type { AnalyticsBundle } from '@/lib/ai-visibility/tinybird-analytics';
import type { ReportData } from '../report-data';
import type { CitationBucket } from './citations';
import type { ReportContext } from './context';

type Competitor = ReportData['competitors'][number];
type TopicBrand = NonNullable<NonNullable<ReportData['topicPerformance']>[number]['brands']>[number];

interface RankCellRow { topic_id: string; brand_id: string; executions_with_brand: number | string | null }
interface TopicTotalRow { topic_id: string; total_executions: number | string | null }

export function trendsOf(bundle: AnalyticsBundle): ReportData['trends'] {
  return (bundle.trends || []).map((day) => ({
    date: day.date,
    visibilityScore: day.visibilityScore,
    mentionRate: day.mentionRate,
    sentiment: day.sentiment,
    avgPosition: day.avgPosition,
  }));
}

/** The leaderboard: the primary brand first, then by visibility. */
export function leaderboardOf(bundle: AnalyticsBundle): Competitor[] {
  return (bundle.competitors || [])
    .map((c) => ({
      competitorName: c.competitorName || 'Unknown',
      domain: c.domain || null,
      avgVisibilityScore: c.avgVisibilityScore || 0,
      avgRank: c.avgRank ?? null,
      avgSentiment: c.avgSentiment ?? null,
      isPrimaryBrand: c.isPrimaryBrand || false,
    }))
    .filter((c) => c.competitorName && c.competitorName !== 'Unknown')
    .sort((a, b) => {
      if (a.isPrimaryBrand && !b.isPrimaryBrand) return -1;
      if (!a.isPrimaryBrand && b.isPrimaryBrand) return 1;
      return b.avgVisibilityScore - a.avgVisibilityScore;
    });
}

export function platformsOf(bundle: AnalyticsBundle, citations: Map<string, number>): ReportData['byPlatform'] {
  return Object.values(bundle.byModel || {}).map((stats) => ({
    model: stats.model,
    totalExecutions: stats.totalExecutions || 0,
    mentionCount: stats.mentionCount || 0,
    mentionRate: stats.mentionRate || 0,
    avgVisibilityScore: stats.avgVisibilityScore || 0,
    citations: citations.get(stats.model) || 0,
    avgPosition: stats.avgRank ?? null,
    avgSentiment: stats.avgSentiment ?? null,
  }));
}

export function topDomainsOf(bundle: AnalyticsBundle): ReportData['topDomains'] {
  return (bundle.topDomains || [])
    .map((d) => ({ domain: d.domain, totalCitations: d.citationCount || 0, isOwnDomain: d.isOwnDomain || false }))
    .sort((a, b) => b.totalCitations - a.totalCitations)
    .slice(0, 10);
}

/** Sentiment counts, and the score: each mention positive 100, neutral 50, negative 0, averaged. */
export function sentimentOf(bundle: AnalyticsBundle): NonNullable<ReportData['sentimentData']> {
  const positive = bundle.sentimentAnalysis?.positiveCount || 0;
  const negative = bundle.sentimentAnalysis?.negativeCount || 0;
  const neutral = bundle.sentimentAnalysis?.neutralCount || 0;
  const total = positive + negative + neutral;
  const avgSentiment = total > 0 ? Math.round((positive * 100 + neutral * 50) / total) : null;
  return { breakdown: { positive, negative, neutral, total }, avgSentiment };
}

/** Share of voice, rank among the leaderboard and the percentile that rank puts the brand in. */
export function standingOf(competitors: Competitor[], totalExecutions: number, totalMentions: number) {
  const totalBrandMentions = competitors.reduce((sum, comp) => sum + (comp.avgVisibilityScore * totalExecutions / 100), 0);
  const shareOfVoice = totalBrandMentions > 0 ? Math.round((totalMentions / totalBrandMentions) * 100 * 10) / 10 : 0;
  const sorted = [...competitors].sort((a, b) => b.avgVisibilityScore - a.avgVisibilityScore);
  const index = sorted.findIndex((c) => c.isPrimaryBrand);
  const industryRank = index >= 0 ? index + 1 : null;
  const totalCompetitors = competitors.length;
  const percentile = totalCompetitors > 0 && industryRank
    ? Math.round(((totalCompetitors - industryRank + 1) / totalCompetitors) * 100)
    : null;
  return { shareOfVoice, industryRank, totalCompetitors, percentile };
}

/**
 * The top ten brands per topic by share of answers naming them (own, competitors and discovered),
 * as the Overview's Top Visible Brands card ranks them. Empty when the reads fail.
 */
async function topicRankings(db: Db, ctx: ReportContext): Promise<Map<string, TopicBrand[]>> {
  const out = new Map<string, TopicBrand[]>();
  try {
    const range = { workspace_id: ctx.workspaceId, date_from: ctx.startDate, date_to: ctx.endDate };
    const [cells, totalsRows, brandRows] = await Promise.all([
      queryPipe<RankCellRow>('comparison_matrix_topic', range),
      queryPipe<TopicTotalRow>('executions_by_topic', range),
      db.from('workspace_brands').select('id, canonical_name, primary_domain').eq('workspace_id', ctx.workspaceId),
    ]);
    const num = (v: number | string | null) => (v == null ? 0 : Number(v));
    const brandById = new Map<string, { name: string; domain: string | null }>();
    for (const b of brandRows.data ?? []) brandById.set(String(b.id), { name: b.canonical_name, domain: b.primary_domain });
    const ownId = String(ctx.ownBrandId || '');
    const totals = new Map<string, number>();
    for (const r of totalsRows ?? []) totals.set(String(r.topic_id), num(r.total_executions));
    const byTopic = new Map<string, Map<string, number>>();
    for (const c of cells ?? []) {
      const tid = String(c.topic_id);
      const tot = totals.get(tid) || 0;
      if (tot <= 0) continue;
      if (!byTopic.has(tid)) byTopic.set(tid, new Map());
      byTopic.get(tid)!.set(String(c.brand_id), Math.round((num(c.executions_with_brand) / tot) * 100));
    }
    for (const [tid, cellMap] of byTopic.entries()) {
      const brands = [...cellMap.entries()]
        .filter(([bid]) => brandById.has(bid))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([bid], i) => {
          const info = brandById.get(bid)!;
          return { rank: i + 1, name: info.name, domain: info.domain, isPrimary: bid === ownId };
        });
      out.set(tid, brands);
    }
  } catch (e) {
    ctx.log.warn('shared report: topic rankings failed', { error: e instanceof Error ? e.message : String(e) });
  }
  return out;
}

/**
 * Every tracked topic, even at 0% for this brand, so a low-visibility prospecting deck lists all
 * topics with real zeros rather than an empty table.
 */
export async function topicsOf(db: Db, ctx: ReportContext, bundle: AnalyticsBundle, buckets: CitationBucket[]): Promise<NonNullable<ReportData['topicPerformance']>> {
  const citationsByTopic = new Map<string, number>();
  for (const c of buckets) {
    if (c.topic_id && c.is_primary_domain === true) {
      const topicId = String(c.topic_id);
      citationsByTopic.set(topicId, (citationsByTopic.get(topicId) || 0) + (c.citations || 0));
    }
  }
  const rankings = await topicRankings(db, ctx);
  return (bundle.topTopics || [])
    .map((t) => {
      const topicId = String(t.topicId);
      return {
        topicId,
        topicName: t.topicName || 'Unknown',
        visibility: t.avgVisibilityScore || 0,
        citations: citationsByTopic.get(topicId) || 0,
        position: t.avgRank ?? null,
        sentiment: t.avgSentiment ?? null,
        brands: rankings.get(topicId) || [],
      };
    })
    .sort((a, b) => b.visibility - a.visibility);
}
