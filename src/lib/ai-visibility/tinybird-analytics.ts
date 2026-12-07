/**
 * Assembles the AI-visibility "analytics" response from one visibility_overview pipe call, in the
 * shape the Overview widgets read. recentMentions is not built here: it needs response previews from
 * Postgres and is added by the route (see recent-mentions.ts). Identity is brand_id; the caller
 * supplies brandsById (domain/kind) and topicNames (labels).
 */
import { queryPipe } from '@/lib/tinybird/query';
import { fetchTrackedBrands } from '@/lib/ai-visibility/workspace-brands';
import type { Db } from '@/lib/supabase/db';
import { utcDay } from '@/lib/dates/utc';

export interface BrandInfo {
  brand_id: string;
  name: string;
  domain: string | null;
  isPrimary: boolean;
  kind: 'own' | 'competitor' | 'discovered';
}

/**
 * Load a workspace's brand and topic maps and build the analytics bundle for its own brand over a
 * date range. Used by background consumers (snapshot emails, shared reports).
 */
export async function getWorkspaceAnalytics(
  supabase: Db,
  workspaceId: string,
  startDate: string,
  endDate: string,
  opts: { platform?: string; topicId?: string; promptIds?: string[]; primaryBrandId?: string } = {},
): Promise<{ bundle: AnalyticsBundle; brandsById: Map<string, BrandInfo>; ownBrandId: string | null }> {
  // Tracked kinds only: see fetchTrackedBrands for why an unfiltered read can drop the own brand.
  const [brandRows, { data: topicRows }] = await Promise.all([
    fetchTrackedBrands(supabase, workspaceId),
    supabase.from('ai_topics').select('id, name').eq('workspace_id', workspaceId),
  ]);
  const brandsById = new Map<string, BrandInfo>();
  for (const b of brandRows) {
    brandsById.set(b.id, { brand_id: b.id, name: b.canonical_name ?? '', domain: b.primary_domain ?? null, isPrimary: b.kind === 'own', kind: b.kind as BrandInfo['kind'] });
  }
  const topicNames = new Map<string, string>();
  for (const t of topicRows ?? []) topicNames.set(t.id, t.name);
  // Own brand only. No "first brand in the map" fallback: labelling a competitor as the protagonist is
  // the failure this whole helper exists to prevent. Prospect decks pass primaryBrandId explicitly.
  const ownBrandId = [...brandsById.values()].find((b) => b.isPrimary)?.brand_id ?? null;
  // Prospecting decks re-base the protagonist to an arbitrary tracked brand (see shared_reports.primary_brand_id).
  // Honour the override only if it resolves to a brand in this workspace; otherwise fall back to the own brand.
  const overrideBrandId = opts.primaryBrandId && brandsById.has(opts.primaryBrandId) ? opts.primaryBrandId : undefined;
  const scopedBrandId = overrideBrandId ?? ownBrandId;

  const empty: AnalyticsBundle = { trends: [], previousTrends: [], previous: null, competitors: [], byModel: {}, overall: {}, sentimentAnalysis: null, topTopics: [], citations: [], citationsFlat: [], topDomains: [] };
  if (!scopedBrandId) return { bundle: empty, brandsById, ownBrandId: null };

  const bundle = await buildAnalyticsFromTinybird({
    workspaceId, brandId: scopedBrandId, startDate, endDate,
    platform: opts.platform, topicId: opts.topicId, promptIds: opts.promptIds, brandsById, topicNames,
    overridePrimaryBrandId: overrideBrandId,
  });
  return { bundle, brandsById, ownBrandId: scopedBrandId };
}

export interface BuildAnalyticsOpts {
  workspaceId: string;
  brandId: string;
  startDate: string;
  endDate: string;
  platform?: string; // omit or 'all' => all platforms
  topicId?: string;  // omit or 'all' => all topics
  promptIds?: string[]; // tag filter resolved to prompt ids; omit => all prompts
  brandsById: Map<string, BrandInfo>;
  topicNames: Map<string, string>;
  /**
   * Also return the comparison window ending the day before startDate: `previous` from the `_prev`
   * columns, and the daily series widened back to this date, with the extra days as `previousTrends`.
   */
  previousFrom?: string;
  /**
   * When set, this brand (not the workspace's own brand) is flagged isPrimaryBrand on the
   * leaderboard, so a prospecting deck highlights it as the protagonist.
   */
  overridePrimaryBrandId?: string;
}

const num = (v: unknown): number => (v == null ? 0 : Number(v));
/** Day before an ISO date, as ISO. */
const prevDayOf = (iso: string) => utcDay(new Date(iso).getTime() - 86400000);
const orNull = (v: unknown): number | null => (v == null ? null : Number(v));

function commonParams(o: BuildAnalyticsOpts, from = o.startDate) {
  const p: Record<string, string | string[]> = {
    workspace_id: o.workspaceId,
    date_from: from,
    date_to: o.endDate,
  };
  if (o.platform && o.platform !== 'all') p.platform = o.platform;
  if (o.topicId && o.topicId !== 'all') p.topic_id = o.topicId;
  if (o.promptIds) p.prompt_ids = o.promptIds;
  return p;
}

export interface TrendDay {
  date: string;
  totalExecutions: number;
  brandMentions: number;
  visibilityScore: number;
  mentionRate: number;
  sentiment: number | null;
  avgPosition: number | null;
  /** Sums and counts kept so a caller can re-aggregate days with the right weights. */
  sentimentSum: number;
  sentimentCount: number;
  rankSum: number;
  rankCount: number;
  brands_detected: number;
  citations: number;
  shareOfVoice: number;
  sovBrandMentions: number;
  sovTotalMentions: number;
}

export interface CompetitorStats {
  competitorName: string;
  domain: string | null;
  avgVisibilityScore: number;
  shareOfVoice: number;
  avgRank: number | null;
  avgSentiment: number | null;
  isPrimaryBrand: boolean;
}

export interface ModelStats {
  model: string;
  totalExecutions: number;
  mentionCount: number;
  mentionRate: number;
  avgVisibilityScore: number;
  avgRank: number | null;
  avgSentiment: number | null;
}

export interface TopicStats {
  topicId: string;
  topicName: string;
  totalExecutions: number;
  avgVisibilityScore: number;
  mentionRate: number;
  avgRank: number | null;
  avgSentiment: number | null;
}

export interface OverallStats {
  visibility_score: number;
  share_of_voice: number;
  mention_rate: number;
  avg_sentiment: number | null;
  avg_brand_rank: number | null;
  total_executions: number;
}

export interface SentimentAnalysis {
  overall: { avgScore: number | null; distribution: { positive: number; neutral: number; negative: number } };
  avgSentiment: number | null;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  answers: number;
}

export interface CitedDomain {
  domain: string;
  sourceType: string;
  citationCount: number;
  avgPosition: number | null;
  isOwnDomain: boolean;
  totalAnswers: number;
  totalPages: number | null;
  usedPercentage: number;
}

export interface AnalyticsBundle {
  trends: TrendDay[];
  /** Days before startDate, present only when previousFrom was given. */
  previousTrends: TrendDay[];
  /** Comparison-window collections, present only when previousFrom was given. */
  previous: { competitors: CompetitorStats[]; byModel: Record<string, ModelStats>; topTopics: TopicStats[] } | null;
  competitors: CompetitorStats[];
  byModel: Record<string, ModelStats>;
  /** Empty only in the bundle getWorkspaceAnalytics returns for a workspace with no own brand. */
  overall: Partial<OverallStats>;
  sentimentAnalysis: SentimentAnalysis | null;
  topTopics: TopicStats[];
  citations: CitedDomain[];
  citationsFlat: CitedDomain[];
  topDomains: CitedDomain[];
}

/**
 * The assembled Overview bundle from one visibility_overview request. Not cached here: the analytics
 * route caches the whole response as one view (keyed by the 'visibility' data version), and the
 * other callers run in the background.
 */
export async function buildAnalyticsFromTinybird(o: BuildAnalyticsOpts): Promise<AnalyticsBundle> {
  const cp = commonParams(o);
  const rows = await queryPipe<OverviewRow>('visibility_overview', {
    ...cp,
    brand_id: o.brandId,
    brands: [...o.brandsById.keys()],
    ...(o.previousFrom ? { prev_date_from: o.previousFrom, prev_date_to: prevDayOf(o.startDate) } : {}),
  });
  return assembleAnalytics(o, splitOverview(rows));
}

/** One row of visibility_overview.pipe (see its DESCRIPTION for which columns each section fills). */
export interface OverviewRow {
  section: string;
  k: string;
  name: string;
  [metric: string]: string | number | null;
}

type Metric = OverviewRow[string];

interface BrandCells {
  executions_with_brand: number; executions_with_brand_prev: number;
  avg_rank: Metric; avg_rank_prev: Metric;
  avg_sentiment: Metric; avg_sentiment_prev: Metric;
}
interface ExecCells { completed_executions: number; completed_executions_prev: number }

interface LeaderboardRow extends BrandCells {
  brand_id: string; brand_name: string; mentions: number; mentions_prev: number;
  share_of_voice: Metric; share_of_voice_prev: Metric; is_own_brand: boolean;
}

/** The overview rows regrouped by section, one row shape per section. */
export interface OverviewSections {
  execTs: { bucket: string; completed_executions: number }[];
  brandTs: { bucket: string; executions_with_brand: number; avg_rank: Metric; avg_sentiment: Metric }[];
  sovTs: { bucket: string; brand_mentions: number; total_mentions: number; share_of_voice: Metric }[];
  citTs: { bucket: string; citations: number }[];
  leaderboard: LeaderboardRow[];
  platBreak: (BrandCells & { platform: string })[];
  execByPlat: (ExecCells & { platform: string })[];
  topicBreak: (BrandCells & { topic_id: string })[];
  execByTopic: (ExecCells & { topic_id: string })[];
  sentSummary: { answers: number; positive: number; neutral: number; negative: number; avg_sentiment: Metric }[];
  topSources: { source_domain: string; citations: number; executions: number; avg_position: Metric; primary_citations: number }[];
  visibility: { mentioned: number; total: number; visibility: number };
}

const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

export function splitOverview(rows: OverviewRow[]): OverviewSections {
  const by = (s: string) => rows.filter((r) => r.section === s);
  const byDay = (a: { bucket: string }, b: { bucket: string }) => String(a.bucket).localeCompare(String(b.bucket));
  const brandCells = (r: OverviewRow): BrandCells => ({
    executions_with_brand: num(r.ewb), executions_with_brand_prev: num(r.ewb_prev),
    avg_rank: r.avg_rank, avg_rank_prev: r.avg_rank_prev,
    avg_sentiment: r.avg_sentiment, avg_sentiment_prev: r.avg_sentiment_prev,
  });
  const execCells = (r: OverviewRow): ExecCells => ({ completed_executions: num(r.completed), completed_executions_prev: num(r.completed_prev) });

  const kpi = by('kpi')[0];
  const total = num(by('exec_total')[0]?.completed);
  const mentioned = num(kpi?.ewb);
  return {
    execTs: by('exec_day').map((r) => ({ bucket: r.k, completed_executions: num(r.completed) })).sort(byDay),
    brandTs: by('brand_day').map((r) => ({ bucket: r.k, executions_with_brand: num(r.ewb), avg_rank: r.avg_rank, avg_sentiment: r.avg_sentiment })).sort(byDay),
    sovTs: by('sov_day').map((r) => ({ bucket: r.k, brand_mentions: num(r.mentions), total_mentions: num(r.all_mentions), share_of_voice: r.sov })).sort(byDay),
    citTs: by('cit_day').map((r) => ({ bucket: r.k, citations: num(r.citations) })).sort(byDay),
    // The leaderboard's order (mentions, then id for a stable tie-break) feeds a stable sort below.
    leaderboard: by('brand')
      .map((r) => ({
        brand_id: r.k, brand_name: r.name, mentions: num(r.mentions), mentions_prev: num(r.mentions_prev),
        share_of_voice: r.sov, share_of_voice_prev: r.sov_prev, is_own_brand: num(r.is_own) > 0, ...brandCells(r),
      }))
      .sort((a, b) => b.mentions - a.mentions || a.brand_id.localeCompare(b.brand_id)),
    platBreak: by('platform').map((r) => ({ platform: r.k, ...brandCells(r) })),
    execByPlat: by('exec_platform').map((r) => ({ platform: r.k, ...execCells(r) })),
    topicBreak: by('topic').map((r) => ({ topic_id: r.k, ...brandCells(r) })),
    execByTopic: by('exec_topic').map((r) => ({ topic_id: r.k, ...execCells(r) })),
    sentSummary: by('sentiment').map((r) => ({
      answers: num(r.answers), positive: num(r.positive), neutral: num(r.neutral), negative: num(r.negative), avg_sentiment: r.avg_sentiment,
    })),
    topSources: by('source')
      .map((r) => ({ source_domain: r.k, citations: num(r.citations), executions: num(r.cited_executions), avg_position: r.avg_position, primary_citations: num(r.primary_citations) }))
      .sort((a, b) => b.citations - a.citations || a.source_domain.localeCompare(b.source_domain)),
    visibility: { mentioned, total, visibility: total > 0 ? round4(mentioned / total) : 0 },
  };
}

function assembleAnalytics(o: BuildAnalyticsOpts, s: OverviewSections): AnalyticsBundle {
  const { execTs, brandTs, sovTs, citTs, leaderboard, platBreak, execByPlat, topicBreak, execByTopic, sentSummary, topSources, visibility } = s;

  // Only the selected window counts here: the series may reach further back to serve the
  // comparison, and folding those days in would inflate every rate on the page.
  const inWindow = (bucket: string) => String(bucket).slice(0, 10) >= o.startDate;
  const totalExecutions = execTs
    .filter((r) => inWindow(r.bucket))
    .reduce((s, r) => s + num(r.completed_executions), 0);

  const emptyDay = (date: string): TrendDay => ({
    date, totalExecutions: 0,
    brandMentions: 0, visibilityScore: 0, mentionRate: 0, sentiment: null, avgPosition: null,
    sentimentSum: 0, sentimentCount: 0, rankSum: 0, rankCount: 0, brands_detected: 0, citations: 0,
    shareOfVoice: 0, sovBrandMentions: 0, sovTotalMentions: 0,
  });
  const byDate = new Map<string, TrendDay>();
  for (const r of execTs) {
    byDate.set(String(r.bucket), { ...emptyDay(String(r.bucket)), totalExecutions: num(r.completed_executions) });
  }
  for (const r of brandTs) {
    const d = String(r.bucket);
    const row = byDate.get(d) || emptyDay(d);
    row.brandMentions = num(r.executions_with_brand);
    row.sentiment = orNull(r.avg_sentiment);
    row.avgPosition = orNull(r.avg_rank);
    row.visibilityScore = row.totalExecutions > 0 ? Math.round((row.brandMentions / row.totalExecutions) * 100) : 0;
    row.mentionRate = row.visibilityScore;
    row.sentimentSum = row.sentiment != null ? row.sentiment * row.totalExecutions : 0;
    row.sentimentCount = row.sentiment != null ? row.totalExecutions : 0;
    row.rankSum = row.avgPosition != null ? row.avgPosition * row.brandMentions : 0;
    row.rankCount = row.avgPosition != null ? row.brandMentions : 0;
    byDate.set(d, row);
  }
  for (const r of citTs) {
    const d = String(r.bucket);
    const row = byDate.get(d);
    if (row) row.citations = num(r.citations);
  }
  // Raw counts are kept beside the share so days can be re-aggregated with the right weights.
  for (const r of sovTs) {
    const d = String(r.bucket);
    const row = byDate.get(d);
    if (row) {
      row.shareOfVoice = num(r.share_of_voice);
      row.sovBrandMentions = num(r.brand_mentions);
      row.sovTotalMentions = num(r.total_mentions);
    }
  }
  const allTrends = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const previousTrends = o.previousFrom ? allTrends.filter((t) => t.date < o.startDate) : [];
  const trends = o.previousFrom ? allTrends.filter((t) => t.date >= o.startDate) : allTrends;

  /*
   * The three collections below are assembled twice when a comparison window was asked for: once
   * from the plain columns and once from their `_prev` twins, off the same rows. `sfx` selects
   * which.
   */
  const f = (row: object | undefined, key: string, sfx: string): unknown =>
    (row ? (row as Record<string, unknown>)[sfx ? `${key}${sfx}` : key] : undefined);

  const buildCompetitors = (sfx: string, execTotal: number): CompetitorStats[] => {
    const seenIds = new Set<string>();
    const out: CompetitorStats[] = leaderboard.filter((b) => {
      const info = o.brandsById.get(String(b.brand_id));
      return info && (info.kind === 'own' || info.kind === 'competitor');
    }).map((b) => {
      const info = o.brandsById.get(String(b.brand_id));
      seenIds.add(String(b.brand_id));
      const ewb = num(f(b, 'executions_with_brand', sfx));
      return {
        competitorName: info?.name || b.brand_name || 'Unknown',
        domain: info?.domain ?? null,
        avgVisibilityScore: execTotal > 0 ? Math.round((ewb / execTotal) * 100) : 0,
        shareOfVoice: num(f(b, 'share_of_voice', sfx)),
        avgRank: orNull(f(b, 'avg_rank', sfx)),
        avgSentiment: orNull(f(b, 'avg_sentiment', sfx)),
        isPrimaryBrand: o.overridePrimaryBrandId ? String(b.brand_id) === o.overridePrimaryBrandId : !!b.is_own_brand,
      };
    });
    // Configured brands are listed even when they had no mentions.
    for (const info of o.brandsById.values()) {
      if (seenIds.has(info.brand_id)) continue;
      if (info.kind !== 'own' && info.kind !== 'competitor') continue;
      out.push({
        competitorName: info.name, domain: info.domain, avgVisibilityScore: 0,
        shareOfVoice: 0, avgRank: null, avgSentiment: null,
        isPrimaryBrand: o.overridePrimaryBrandId ? info.brand_id === o.overridePrimaryBrandId : info.isPrimary,
      });
    }
    out.sort((a, b) => b.avgVisibilityScore - a.avgVisibilityScore);
    return out;
  };

  const platBreakByModelMap = new Map<string, OverviewSections['platBreak'][number]>();
  for (const r of platBreak) platBreakByModelMap.set(String(r.platform), r);
  const buildByModel = (sfx: string) => {
    const out: Record<string, ModelStats> = {};
    for (const r of execByPlat) {
      const m = String(r.platform);
      const tot = num(f(r, 'completed_executions', sfx));
      const br = platBreakByModelMap.get(m);
      const ewb = br ? num(f(br, 'executions_with_brand', sfx)) : 0;
      const rate = tot > 0 ? Math.round((ewb / tot) * 100) : 0;
      out[m] = {
        model: m, totalExecutions: tot, mentionCount: ewb, mentionRate: rate,
        avgVisibilityScore: rate,
        avgRank: br ? orNull(f(br, 'avg_rank', sfx)) : null,
        avgSentiment: br ? orNull(f(br, 'avg_sentiment', sfx)) : null,
      };
    }
    return out;
  };

  const topicBreakByIdMap = new Map<string, OverviewSections['topicBreak'][number]>();
  for (const r of topicBreak) topicBreakByIdMap.set(String(r.topic_id), r);
  const buildTopTopics = (sfx: string): TopicStats[] => execByTopic.map((r) => {
    const tid = String(r.topic_id);
    const tot = num(f(r, 'completed_executions', sfx));
    const br = topicBreakByIdMap.get(tid);
    const ewb = br ? num(f(br, 'executions_with_brand', sfx)) : 0;
    const vis = tot > 0 ? Math.round((ewb / tot) * 100) : 0;
    return {
      topicId: tid, topicName: o.topicNames.get(tid) || 'Unknown',
      totalExecutions: tot, avgVisibilityScore: vis, mentionRate: vis,
      avgRank: br ? orNull(f(br, 'avg_rank', sfx)) : null,
      avgSentiment: br ? orNull(f(br, 'avg_sentiment', sfx)) : null,
    };
  }).sort((a, b) => b.avgVisibilityScore - a.avgVisibilityScore);

  // Only configured brands (own + competitor) belong on the leaderboard; discovered brands are dropped,
  // though the pipe's share-of-voice denominators still count their mentions.
  const competitors = buildCompetitors('', totalExecutions);
  const byModel = buildByModel('');
  const topTopics = buildTopTopics('');

  const prevTotalExecutions = o.previousFrom
    ? execByPlat.reduce((sum, r) => sum + num(r.completed_executions_prev), 0)
    : 0;
  const previous = o.previousFrom
    ? {
        competitors: buildCompetitors('_prev', prevTotalExecutions),
        byModel: buildByModel('_prev'),
        topTopics: buildTopTopics('_prev'),
      }
    : null;

  const primary = competitors.find((c) => c.isPrimaryBrand);
  const visTotal = visibility ? num(visibility.total) : totalExecutions;
  // Share of voice of the selected brand, like the visibility and sentiment cards beside it.
  const selectedLbRow = leaderboard.find((b) => String(b.brand_id) === o.brandId);
  const selectedSov = selectedLbRow ? num(selectedLbRow.share_of_voice) : (primary?.shareOfVoice || 0);
  const overall: OverallStats = {
    visibility_score: visibility ? Math.round(num(visibility.visibility) * 100) : 0,
    share_of_voice: selectedSov,
    mention_rate: visibility ? Math.round(num(visibility.visibility) * 100) : 0,
    avg_sentiment: primary?.avgSentiment ?? null,
    avg_brand_rank: primary?.avgRank ?? null,
    total_executions: visTotal,
  };

  // One score: each mention of the selected brand is positive (100), neutral (50) or negative (0),
  // averaged. Counts are mentions by label; answers are answers that mention the brand at all.
  const sent = sentSummary[0];
  const positiveCount = num(sent?.positive), neutralCount = num(sent?.neutral), negativeCount = num(sent?.negative);
  const sentScore = Number(sent?.avg_sentiment);
  const avgScore = positiveCount + neutralCount + negativeCount > 0 && Number.isFinite(sentScore) ? Math.round(sentScore) : null;
  const sentimentAnalysis: SentimentAnalysis = {
    overall: { avgScore, distribution: { positive: positiveCount, neutral: neutralCount, negative: negativeCount } },
    avgSentiment: avgScore, positiveCount, neutralCount, negativeCount, answers: num(sent?.answers),
  };

  const citations: CitedDomain[] = topSources.map((r) => {

    const c = num(r.citations);
    return {
      domain: r.source_domain, sourceType: 'unknown', citationCount: c,
      avgPosition: orNull(r.avg_position), isOwnDomain: num(r.primary_citations) > 0,
      totalAnswers: num(r.executions), totalPages: null,
      usedPercentage: totalExecutions > 0 ? Math.round((c / totalExecutions) * 100) : 0,
    };
  });

  return {
    trends, previousTrends, previous, competitors, byModel, overall, sentimentAnalysis, topTopics,
    citations, citationsFlat: citations, topDomains: citations.slice(0, 20),
  };
}
