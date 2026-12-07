// API: Shopping brand rankings by topic, platform or prompt, for the Brands tab's Top Visible Brands
// card. Same payload as /api/ai-visibility/brand-rankings (src/lib/shopping/brand-rankings.ts).
// Cached whole under the 'shopping' data version.

import { route, RouteError } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { requestDates, requireShopping, shoppingContextFor, viewParams, viewTtl } from '@/lib/shopping/api-context';
import { getShoppingBrandRankings } from '@/lib/shopping/brand-rankings';
import type { RankingDimension } from '@/lib/ai-visibility/brand-rankings';

const DIMENSIONS: RankingDimension[] = ['topic', 'platform', 'prompt'];

export const GET = route({ cache: true }, async ({ req, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const dimension = (sp.get('dimension') || 'topic') as RankingDimension;
  if (!DIMENSIONS.includes(dimension)) throw new RouteError(400, 'Invalid dimension');
  await requireShopping(ws);
  const dates = requestDates(sp);
  return time('view', withViewCache({
    workspaceId: ws.workspaceId,
    domain: 'shopping',
    view: 'shopping-brand-rankings:v2',
    params: { ...viewParams(sp, ws), dimension },
    ttlSeconds: viewTtl(sp),
    isEmpty: (v) => v.rows.length === 0,
    compute: async () => getShoppingBrandRankings(await shoppingContextFor(ws, sp, dates), dimension),
  }));
});
