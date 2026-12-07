/**
 * Brand rankings by topic, platform or prompt for the Performance Matrix and Top Visible Brands
 * cards: every tracked brand's visibility, rank and sentiment per group, with changes, in one cached
 * payload (lib/ai-visibility/brand-rankings). dimension=all returns all three single-dimension
 * payloads, so the Overview's two cards share one request and one cached view.
 */

import { withViewCache } from '@/lib/cache/redis-cache';
import { getBrandRankings, type RankingDimension, type BrandRankings } from '@/lib/ai-visibility/brand-rankings';
import { promptScopeFromRequest } from '@/lib/ai-visibility/prompt-tags';
import { route, RouteError } from '@/lib/route';
import { trackedBrandsOf, topicNamesOf, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

const DIMENSIONS: RankingDimension[] = ['topic', 'platform', 'prompt'];

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const dimension = (sp.get('dimension') || 'topic') as RankingDimension | 'all';
  if (dimension !== 'all' && !DIMENSIONS.includes(dimension)) throw new RouteError(400, 'Invalid dimension');
  const startDate = sp.get('start_date')?.slice(0, 10);
  const endDate = sp.get('end_date')?.slice(0, 10);
  if (!startDate || !endDate) throw new RouteError(400, 'start_date and end_date are required');
  const topicId = filterValue(sp.get('topic_id')) ?? null;
  const platform = filterValue(sp.get('model')) ?? null;

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  const tracked = trackedBrandsOf(ws);
  const one = (dim: RankingDimension) => getBrandRankings({
    admin: db, workspaceId, tracked, topicNames: topicNamesOf(ws),
    dimension: dim, startDate, endDate, platform, topicId, promptIds,
  });

  const data = await time('view', withViewCache<BrandRankings | Record<RankingDimension, BrandRankings>>({
    workspaceId,
    domain: 'visibility',
    view: `ai-brand-rankings:${dimension}:v4`,
    params: {
      from: startDate, to: endDate, platform: platform ?? 'all', topic: topicId ?? 'all', prompts: promptIds ?? null,
      brands: ws.trackedBrands.map((b) => `${b.brand_id}:${b.name}:${b.domain ?? ''}`),
      topics: ws.topics.map((x) => `${x.id}:${x.name}`),
    },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => ('rows' in v ? !(v as BrandRankings).rows.length : DIMENSIONS.every((d) => !(v as Record<RankingDimension, BrandRankings>)[d].rows.length)),
    compute: async () => {
      if (dimension !== 'all') return one(dimension);
      const [platformR, topicR, promptR] = await Promise.all([one('platform'), one('topic'), one('prompt')]);
      return { platform: platformR, topic: topicR, prompt: promptR };
    },
  }));
  return data;
});
