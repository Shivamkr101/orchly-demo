/**
 * The AI-visibility Overview. Warm: the workspace context and the view payload, two Redis reads and no
 * Postgres. On a miss, visibility_overview (every KPI, series and breakdown, previous period inline)
 * and recent_mentions_feed run in parallel, plus one Postgres read for the listed answers. Cached
 * whole under the 'visibility' data version, which ingest bumps once per landed batch.
 */

import { withViewCache } from '@/lib/cache/redis-cache';
import { resolveTrackedBrand } from '@/lib/ai-visibility/workspace-brands';
import { buildAnalyticsFromTinybird, type BrandInfo } from '@/lib/ai-visibility/tinybird-analytics';
import { getRecentBrandMentions } from '@/lib/ai-visibility/recent-mentions';
import { promptScopeFromRequest } from '@/lib/ai-visibility/prompt-tags';
import { route, RouteError } from '@/lib/route';
import { trackedBrandsOf, topicNamesOf, previousWindow, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const topicId = sp.get('topic_id') || 'all';
  const model = sp.get('model'); // 'all' or a platform
  const brandName = sp.get('brand_name');
  const brandDomain = sp.get('brand_domain');
  const includePrevious = sp.get('include_previous') === 'true';
  const startDateParam = sp.get('start_date');
  const endDateParam = sp.get('end_date');

  if (!startDateParam || !endDateParam) {
    throw new RouteError(400, 'start_date and end_date are required');
  }
  const startDate = startDateParam.split('T')[0];
  const endDate = endDateParam.split('T')[0];

  /*
   * Tracked brands (own + competitor) and topic names come from the context. Resolution never falls
   * back to "the first brand in the list": an unresolvable brand yields empty analytics, which is
   * visibly wrong rather than plausibly wrong (see workspace-brands).
   */
  const tracked = trackedBrandsOf(ws);
  const brandId = resolveTrackedBrand(tracked, { domain: brandDomain, name: brandName })?.id ?? null;
  if (!brandId) return { analytics: emptyAnalytics() };

  // A tag, branding or intent filter resolves to prompt ids (one Postgres read, filtered requests only).
  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-visibility-analytics:v2',
    params: {
      brand: brandId, topic: topicId, from: startDate, to: endDate, model: filterValue(model) ?? 'all',
      prev: includePrevious ? 1 : 0, prompts: promptIds ?? null,
      // Brand and topic labels are part of the payload; renames retire it via the context version.
      brands: ws.trackedBrands.map((b) => `${b.brand_id}:${b.name}:${b.domain ?? ''}:${b.kind}`),
      topics: ws.topics.map((x) => `${x.id}:${x.name}`),
    },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.analytics.trends.length && !v.analytics.competitors.some((c) => c.avgVisibilityScore > 0),
    compute: async () => {
      const brandsById = new Map<string, BrandInfo>();
      for (const b of tracked) {
        brandsById.set(b.id, {
          brand_id: b.id, name: b.canonical_name ?? '', domain: b.primary_domain ?? null,
          isPrimary: b.kind === 'own', kind: b.kind as BrandInfo['kind'],
        });
      }
      const baseOpts = {
        workspaceId, brandId, startDate, endDate,
        platform: model || undefined, topicId, promptIds, brandsById, topicNames: topicNamesOf(ws),
      };
      // The comparison window has the same length and ends the day before the selected one.
      const prev = includePrevious ? previousWindow(startDate, endDate) : null;
      const [bundle, recentMentions] = await Promise.all([
        buildAnalyticsFromTinybird(prev ? { ...baseOpts, previousFrom: prev.from } : baseOpts),
        getRecentBrandMentions({
          db, workspaceId, brand: brandsById.get(brandId)!,
          topicId, startDate, endDate, model, promptIds,
        }),
      ]);
      const previousPeriod = bundle.previous ? { ...bundle.previous, trends: bundle.previousTrends } : null;
      return {
        analytics: {
          trends: bundle.trends,
          competitors: bundle.competitors,
          byModel: bundle.byModel,
          overall: bundle.overall,
          sentimentAnalysis: bundle.sentimentAnalysis,
          topTopics: bundle.topTopics,
          citations: bundle.citationsFlat,
          citationsFlat: bundle.citationsFlat,
          topDomains: bundle.topDomains,
          recentMentions,
          ...(previousPeriod ? { previousPeriod } : {}),
        },
      };
    },
  }));
});

function emptyAnalytics() {
  return {
    trends: [], competitors: [], byModel: {},
    overall: { visibility_score: 0, share_of_voice: 0, mention_rate: 0, avg_sentiment: null, avg_brand_rank: null, total_executions: 0 },
    sentimentAnalysis: { overall: { avgScore: null, distribution: { positive: 0, neutral: 0, negative: 0 } }, avgSentiment: null, positiveCount: 0, neutralCount: 0, negativeCount: 0, answers: 0 },
    topTopics: [], citations: [], citationsFlat: [], topDomains: [], recentMentions: [],
  };
}
