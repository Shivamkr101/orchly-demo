// Shopping Brands and Merchants, one view per request: brands (grain-free payload), series (charts
// over time, by `granularity`), merchants, or no view for all three merged, which older clients read.
// Each view is cached whole under the 'shopping' data version, looked up before any Postgres read.

import { route, RouteError } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { requestDates, requireShopping, shoppingContextFor, viewParams, viewTtl } from '@/lib/shopping/api-context';
import {
  computeBrandsView, computeSeriesView, computeMerchantsView, DEFAULT_MERCHANT_LIMIT, EMPTY_VISIBILITY,
} from '@/lib/shopping/analytics';

const VIEWS = new Set(['brands', 'series', 'merchants', 'all']);

export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  await requireShopping(ws);
  const sp = req.nextUrl.searchParams;
  const dates = requestDates(sp);
  const view = sp.get('view') || 'all';
  if (!VIEWS.has(view)) throw new RouteError(400, 'Invalid view');
  const merchantLimit = Math.min(100, Math.max(1, Number(sp.get('merchant_limit')) || DEFAULT_MERCHANT_LIMIT));

  const analytics = await time('view', withViewCache({
    workspaceId,
    domain: 'shopping',
    view: `shopping-analytics-${view}:v2`,
    params: {
      ...viewParams(sp, ws, view === 'series' || view === 'all' ? ['granularity'] : []),
      ...(view === 'merchants' || view === 'all' ? { merchant_limit: merchantLimit } : {}),
    },
    ttlSeconds: viewTtl(sp),
    isEmpty: isEmptyView,
    compute: async () => {
      const ctx = await shoppingContextFor(ws, sp, dates);
      // No own brand yet: nothing is anyone's, so the Brands views are empty.
      if (view === 'brands') return ctx.brandId ? computeBrandsView(ctx) : emptyBrands();
      if (view === 'series') return ctx.brandId ? computeSeriesView(ctx) : { trends: [], modeRateSeries: [] };
      if (view === 'merchants') return computeMerchantsView(ctx, merchantLimit);
      if (!ctx.brandId) return { ...emptyBrands(), trends: [], modeRateSeries: [], merchantShare: [], brandShareByMerchant: [], hasMoreMerchants: false };
      const [brands, series, merchants] = await Promise.all([computeBrandsView(ctx), computeSeriesView(ctx), computeMerchantsView(ctx, merchantLimit)]);
      return { ...brands, ...series, ...merchants };
    },
  }));
  return { analytics };
});

function emptyBrands() {
  return { visibility: EMPTY_VISIBILITY, leaderboard: [], positionFrequency: [], topProducts: [] };
}

function isEmptyView(v: Partial<Record<'leaderboard' | 'trends' | 'modeRateSeries' | 'merchantShare', unknown>> | null | undefined): boolean {
  if (!v) return true;
  const lists = [v.leaderboard, v.trends, v.modeRateSeries, v.merchantShare].filter((l): l is unknown[] => Array.isArray(l));
  return lists.length > 0 && lists.every((l) => l.length === 0);
}
