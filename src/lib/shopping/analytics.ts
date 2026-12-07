// Shopping Brands and Merchants, from Tinybird, split by what each part depends on so a change
// recomputes only what it must: brands (grain-free), series (the only part that depends on the grain)
// and merchants. The previous window rides in the same pipe as the current one (cur/prev columns).

import { queryPipe, queryPipeOne } from '@/lib/tinybird/query';
import { withViewCache, hashParams } from '@/lib/cache/redis-cache';
import {
  basePipeParams, brandLabel, previousFrom, UNBRANDED_ID, SHOPPING_VIEW_TTL_SECONDS, type ShoppingContext,
} from './api-context';

/** Leaderboard rows returned (the selected brand is added whatever its rank). */
const LEADERBOARD_LIMIT = 100;
const POSITION_BRANDS = 10;
const TOP_PRODUCTS = 12;
export const DEFAULT_MERCHANT_LIMIT = 10;
const MERCHANT_SHARE_LIMIT = 100;

const round1 = (n: number) => Math.round(n * 10) / 10;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? 0 : Number(v));
/** A numeric pipe column: analytics backends may return counts as strings. */
type Num = number | string | null | undefined;

export interface BrandOverviewRow {
  brand_id: string; brand_name?: string | null;
  appearances?: Num; executions_with_brand?: Num; avg_position?: Num; reciprocal_position_sum?: Num;
  avg_rating?: Num; is_own_brand?: Num | boolean; is_unbranded?: Num | boolean; share_of_voice?: Num;
  first_card?: Num; second_card?: Num; third_card?: Num; fourplus_card?: Num;
  prev_appearances?: Num; prev_executions_with_brand?: Num; prev_avg_position?: Num; prev_share_of_voice?: Num;
  total_shopping_executions?: Num; prev_total_shopping_executions?: Num;
}

interface TopProductRow {
  product_id: string; name: string; brand_id: string; brand_name?: string | null; image_url?: string | null;
  appearances?: Num; avg_position?: Num; mentioned_price?: Num; rating?: Num;
}

interface SeriesRow {
  bucket: string;
  total_executions?: Num; shopping_executions?: Num; shopping_product_total?: Num; mode_rate?: Num;
  total_appearances?: Num; appearances?: Num; executions_with_brand?: Num; avg_position?: Num;
}

interface MerchantShareRow {
  merchant_id: string; merchant_name?: string | null; merchant_share?: Num; prev_merchant_share?: Num;
  option_rows?: Num; executions_with_merchant?: Num; products?: Num;
}

interface BrandShareByMerchantRow {
  merchant_id: string; merchant_name?: string | null; merchant_total?: Num;
  brand_id: string; option_rows?: Num; brand_share_in_merchant?: Num; rn?: Num;
}

interface MerchantBrandShare {
  brand_id: string; name: string; isUnbranded: boolean; domain: string | null; isOwn: boolean;
  option_rows: number; brand_share_in_merchant: number; rn: number;
}

interface CoverageRow { coverage: number; total_appearances: number; unbranded_appearances: number }

interface TopTopicRow { topic_id: string; total_executions: number; shopping_executions: number; trigger_rate: number }

/** Percent change, or null with nothing to compare against. */
const pctChange = (cur: number, prev: number | undefined) => (prev && prev > 0 ? round1(((cur - prev) / prev) * 100) : null);

export interface ShoppingVisibility {
  mentioned: number; total: number; visibility: number;
  visibility_low: number; visibility_high: number; visibility_weighted: number;
}

export const EMPTY_VISIBILITY: ShoppingVisibility = { mentioned: 0, total: 0, visibility: 0, visibility_low: 0, visibility_high: 0, visibility_weighted: 0 };

/** Presence rate with a 95% Wilson interval, as shopping_brand_visibility computed it. */
export function wilsonVisibility(mentioned: number, total: number, recipSum: number): ShoppingVisibility {
  if (!(total > 0)) return { ...EMPTY_VISIBILITY, mentioned };
  const z = 1.96, p = mentioned / total;
  const denom = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return {
    mentioned, total,
    visibility: round4(p),
    visibility_weighted: round4(recipSum / total),
    visibility_low: round4((centre - spread) / denom),
    visibility_high: round4((centre + spread) / denom),
  };
}

export function shapeBrandOverview(rows: BrandOverviewRow[], ctx: Pick<ShoppingContext, 'brandId' | 'brandsById'>) {
  const total = num(rows[0]?.total_shopping_executions);
  const prevTotal = num(rows[0]?.prev_total_shopping_executions);
  const selected = rows.find((r) => r.brand_id === (ctx.brandId ?? UNBRANDED_ID));
  const label = (id: string, name?: string | null) => brandLabel(ctx, id, name);

  const leaderboard = rows.map((r) => {
    const lbl = label(r.brand_id, r.brand_name);
    const visibility = total > 0 ? round1((num(r.executions_with_brand) / total) * 100) : 0;
    const hadPrev = num(r.prev_appearances) > 0;
    const prevVisibility = hadPrev && prevTotal > 0 ? (num(r.prev_executions_with_brand) / prevTotal) * 100 : undefined;
    const prevPosition = hadPrev ? num(r.prev_avg_position) : 0;
    const position = num(r.avg_position);
    return {
      brand_id: r.brand_id, name: lbl.name, isOwn: lbl.isOwn, isUnbranded: lbl.isUnbranded, domain: lbl.domain,
      appearances: num(r.appearances), executions_with_brand: num(r.executions_with_brand),
      avg_position: position, avg_rating: num(r.avg_rating),
      share_of_voice: num(r.share_of_voice), is_own_brand: !!Number(r.is_own_brand),
      visibility,
      // Position change is reversed: a lower position is better.
      visibilityChange: pctChange(visibility, prevVisibility),
      sovChange: pctChange(num(r.share_of_voice), hadPrev ? num(r.prev_share_of_voice) : undefined),
      positionChange: prevPosition > 0 ? round1(((prevPosition - position) / prevPosition) * 100) : null,
    };
  });

  const positionFrequency = rows
    .filter((r) => !Number(r.is_unbranded) && r.brand_id !== UNBRANDED_ID)
    .sort((a, b) => num(b.appearances) - num(a.appearances))
    .slice(0, POSITION_BRANDS)
    .map((r) => {
      const lbl = label(r.brand_id, r.brand_name);
      return {
        brand_id: r.brand_id, name: lbl.name, brand_domain: lbl.domain,
        first_card: num(r.first_card), second_card: num(r.second_card), third_card: num(r.third_card),
        fourplus_card: num(r.fourplus_card), appearances: num(r.appearances), avg_position: num(r.avg_position),
      };
    });

  return {
    visibility: wilsonVisibility(num(selected?.executions_with_brand), total, num(selected?.reciprocal_position_sum)),
    leaderboard,
    positionFrequency,
  };
}

function shapeTopProducts(rows: TopProductRow[], ctx: Pick<ShoppingContext, 'brandsById'>) {
  return rows.map((r) => {
    const lbl = brandLabel(ctx, r.brand_id, r.brand_name);
    return {
      product_id: r.product_id, title: r.name,
      brand_id: r.brand_id, brand_name: lbl.name, brand_domain: lbl.domain,
      image_url: r.image_url, appearances: num(r.appearances), avg_position: num(r.avg_position),
      avg_price: num(r.mentioned_price), avg_rating: num(r.rating),
    };
  });
}

export type ShoppingBrandsView = ReturnType<typeof shapeBrandOverview> & { topProducts: ReturnType<typeof shapeTopProducts> };

/**
 * Headline visibility, leaderboard with previous-window changes, position frequency and top
 * products: shopping_brand_overview and shopping_products_table.
 */
export async function computeBrandsView(ctx: ShoppingContext): Promise<ShoppingBrandsView> {
  const base = basePipeParams(ctx);
  const [overview, products] = await Promise.all([
    queryPipe<BrandOverviewRow>('shopping_brand_overview', {
      ...base, prev_from: previousFrom(ctx.startDate, ctx.endDate), limit: LEADERBOARD_LIMIT,
      ...(ctx.brandId ? { brand_id: ctx.brandId } : {}),
    }),
    // Top products need no previous window: an empty one (prev_from = date_from) is the cheapest read.
    queryPipe<TopProductRow>('shopping_products_table', { ...base, prev_from: ctx.startDate, scope: 'all', order_by: 'appearances', limit: TOP_PRODUCTS }),
  ]);
  return { ...shapeBrandOverview(overview, ctx), topProducts: shapeTopProducts(products, ctx) };
}

export function shapeSeries(rows: SeriesRow[]) {
  const modeRateSeries = rows
    .filter((r) => num(r.total_executions) > 0)
    .map((r) => ({
      bucket: String(r.bucket),
      total_executions: num(r.total_executions),
      shopping_executions: num(r.shopping_executions),
      shopping_product_total: num(r.shopping_product_total),
      mode_rate: num(r.mode_rate),
    }));
  const withBrand = rows.filter((r) => num(r.appearances) > 0);
  const brandSeries = withBrand.map((r) => ({
    bucket: String(r.bucket),
    appearances: num(r.appearances),
    executions_with_brand: num(r.executions_with_brand),
    avg_position: num(r.avg_position),
  }));
  const trends = withBrand.map((r) => {
    const shop = num(r.shopping_executions);
    const cards = num(r.total_appearances);
    return {
      date: String(r.bucket),
      visibility: shop > 0 ? round1((num(r.executions_with_brand) / shop) * 100) : 0,
      sov: cards > 0 ? round1((num(r.appearances) / cards) * 100) : 0,
      position: num(r.avg_position),
    };
  });
  return { trends, modeRateSeries, brandSeries };
}

async function computeSeries(ctx: ShoppingContext) {
  const rows = await queryPipe<SeriesRow>('shopping_brand_series', {
    ...basePipeParams(ctx),
    brand_id: ctx.brandId ?? UNBRANDED_ID,
    ...(ctx.granularity ? { granularity: ctx.granularity } : {}),
  });
  return shapeSeries(rows);
}

/** The UI's series payload: the raw brand series is only for the public API. */
export async function computeSeriesView(ctx: ShoppingContext) {
  const { trends, modeRateSeries } = await computeSeries(ctx);
  return { trends, modeRateSeries };
}

export function shapeMerchantShare(rows: MerchantShareRow[], ctx: Pick<ShoppingContext, 'merchantsById'>) {
  return rows.map((r) => {
    const m = ctx.merchantsById.get(r.merchant_id);
    const share = num(r.merchant_share);
    const prev = r.prev_merchant_share == null ? undefined : num(r.prev_merchant_share);
    return {
      merchant_id: r.merchant_id, name: m?.name || r.merchant_name || 'Unknown',
      domain: m?.domain ?? null, isOwn: m?.isOwn ?? false,
      option_rows: num(r.option_rows), merchant_share: share,
      executions_with_merchant: num(r.executions_with_merchant), products: num(r.products),
      change: pctChange(share, prev),
    };
  });
}

/** Rows (merchant x brand) grouped per merchant, the first `limit` merchants, and whether more exist. */
export function shapeBrandShareByMerchant(
  rows: BrandShareByMerchantRow[], ctx: Pick<ShoppingContext, 'merchantsById' | 'brandsById'>, limit: number,
  extraBrands: Map<string, { name: string; domain: string | null }> = new Map(),
) {
  const byMerchant = new Map<string, { merchant_id: string; name: string; domain: string | null; isOwn: boolean; merchant_total: number; brands: MerchantBrandShare[] }>();
  for (const r of rows) {
    if (!byMerchant.has(r.merchant_id)) {
      const m = ctx.merchantsById.get(r.merchant_id);
      byMerchant.set(r.merchant_id, {
        merchant_id: r.merchant_id, name: m?.name || r.merchant_name || 'Unknown',
        domain: m?.domain ?? null, isOwn: m?.isOwn ?? false, merchant_total: num(r.merchant_total), brands: [],
      });
    }
    // Discovered brands (seen in answers, not tracked) are not in brandsById; name them from Postgres.
    const extra = extraBrands.get(r.brand_id);
    const lbl = brandLabel(ctx, r.brand_id, extra?.name);
    byMerchant.get(r.merchant_id)!.brands.push({
      brand_id: r.brand_id, name: lbl.name, isUnbranded: lbl.isUnbranded, domain: lbl.domain ?? extra?.domain ?? null, isOwn: lbl.isOwn,
      option_rows: num(r.option_rows), brand_share_in_merchant: num(r.brand_share_in_merchant), rn: num(r.rn),
    });
  }
  const all = [...byMerchant.values()];
  return { brandShareByMerchant: all.slice(0, limit), hasMoreMerchants: all.length > limit };
}

/**
 * The Merchants tab: shopping_merchant_overview and shopping_brand_share_by_merchant.
 */
export async function computeMerchantsView(ctx: ShoppingContext, merchantLimit = DEFAULT_MERCHANT_LIMIT) {
  const base = basePipeParams(ctx);
  const [share, byMerchant] = await Promise.all([
    queryPipe<MerchantShareRow>('shopping_merchant_overview', { ...base, prev_from: previousFrom(ctx.startDate, ctx.endDate), limit: MERCHANT_SHARE_LIMIT }),
    // One merchant more than shown says whether "Show more" has anything to show.
    queryPipe<BrandShareByMerchantRow>('shopping_brand_share_by_merchant', { ...base, top_n: 8, merchant_limit: merchantLimit + 1 }),
  ]);
  const extra = await untrackedBrandNames(ctx, byMerchant.map((r) => r.brand_id));
  return { merchantShare: shapeMerchantShare(share, ctx), ...shapeBrandShareByMerchant(byMerchant, ctx, merchantLimit, extra) };
}

/** Names for brands the context does not carry (discovered in answers, not tracked). */
async function untrackedBrandNames(ctx: ShoppingContext, ids: string[]) {
  const out = new Map<string, { name: string; domain: string | null }>();
  const missing = [...new Set(ids)].filter((id) => id && id !== UNBRANDED_ID && !ctx.brandsById.has(id));
  if (!missing.length || !ctx.supabase) return out;
  const { data } = await ctx.supabase.from('workspace_brands').select('id, canonical_name, primary_domain')
    .eq('workspace_id', ctx.workspaceId).in('id', missing.slice(0, 500));
  for (const b of data ?? []) {
    out.set(b.id, { name: b.canonical_name, domain: b.primary_domain });
  }
  return out;
}

/**
 * Everything the Shopping page shows plus coverage, top topics and the raw brand series, for the public
 * API's getShoppingOverview. Cached whole under the 'shopping' data version.
 */
export async function buildShoppingAnalytics(ctx: ShoppingContext) {
  return withViewCache({
    workspaceId: ctx.workspaceId,
    domain: 'shopping',
    view: 'shopping-api-overview:v2',
    params: {
      ...basePipeParams(ctx),
      brand: ctx.brandId ?? '',
      gran: ctx.granularity ?? '',
      labels: hashParams({ b: [...ctx.brandsById.values()].map((b) => `${b.brand_id}|${b.name}|${b.domain ?? ''}|${b.kind}`), t: [...ctx.topicNames].map(([id, n]) => `${id}|${n}`) }),
    },
    ttlSeconds: SHOPPING_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.leaderboard.length && !v.merchantShare.length,
    compute: () => computeApiOverview(ctx),
  });
}

async function computeApiOverview(ctx: ShoppingContext) {
  const base = basePipeParams(ctx);
  const [brands, series, merchants, coverage, topTopics] = await Promise.all([
    computeBrandsView(ctx),
    computeSeries(ctx),
    computeMerchantsView(ctx, MERCHANT_SHARE_LIMIT),
    queryPipeOne<CoverageRow>('shopping_brand_coverage', base),
    queryPipe<TopTopicRow>('shopping_top_topics', { ...base, limit: 20 }),
  ]);
  return {
    visibility: brands.visibility,
    trends: series.trends,
    brandSeries: series.brandSeries,
    modeRateSeries: series.modeRateSeries,
    leaderboard: brands.leaderboard,
    positionFrequency: brands.positionFrequency,
    coverage: coverage ?? { coverage: 1, total_appearances: 0, unbranded_appearances: 0 },
    topTopics: topTopics.map((r) => ({
      topic_id: r.topic_id, name: ctx.topicNames.get(r.topic_id) || 'Untitled topic',
      total_executions: r.total_executions, shopping_executions: r.shopping_executions, trigger_rate: r.trigger_rate,
    })),
    topProducts: brands.topProducts,
    merchantShare: merchants.merchantShare,
    brandShareByMerchant: merchants.brandShareByMerchant,
  };
}
