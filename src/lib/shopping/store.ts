import type { Db } from '@/lib/supabase/db';
import type { TablesInsert } from '@/types/database';
import { log } from '@/lib/log';
import { toJson } from '@/lib/supabase/json';
import { BrandResolver } from '@/lib/brand-identity/resolver';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { analyticsWritable, ingest } from '@/lib/analytics/write';
import {
  toTbDateTime,
  type Platform,
  type ShoppingProductEvent,
  type ShoppingMerchantEvent,
} from '@/lib/tinybird/events';
import { getMerchantResolver } from './merchant-resolver';
import { parsePrice, priceStatsFromOptions } from './price';
import {
  normalizeTitle, extractSku, extractFallbackBrandToken, productId, normalizeProductUrl,
  positionBucket, UNBRANDED_BRAND_ID,
} from './identity';
import type { NormalizedShoppingProduct } from './normalize';

/** A carousel card after identity resolution, handed to storeProductMentions. */
export interface ResolvedCard {
  productId: string;
  brandId: string;
  brandName: string;
  title: string;
  position: number;
  price: number;
  currency: string;
  rating: number;
  reviews: number;
  imageUrl: string;
  link: string;
  productUrl: string | null;
}

export interface ShoppingStoreContext {
  executionId: string;
  workspaceId: string;
  topicId: string;
  promptId: string;
  platform: Platform;
  country: string;
  eventTime: Date;
}

/** Attribute a product title to a canonical brand: known-name prefix, then a leading token, then Unbranded. */
async function resolveProductBrand(
  title: string,
  brandResolver: BrandResolver,
): Promise<{ brandId: string; brandName: string; isPrimary: boolean }> {
  const ownId = brandResolver.getOwnBrandId();

  const prefixId = brandResolver.matchLongestNamePrefix(title);
  if (prefixId) {
    const b = brandResolver.getBrand(prefixId);
    return { brandId: prefixId, brandName: b?.canonicalName ?? '', isPrimary: prefixId === ownId };
  }

  // Resolving the token creates a discovered brand.
  const token = extractFallbackBrandToken(title);
  if (token) {
    const resolved = await brandResolver.resolve(token, null);
    if (resolved) return { brandId: resolved.brandId, brandName: resolved.canonicalName, isPrimary: resolved.isPrimary };
  }

  // Brand-less products are counted everywhere but never ranked.
  return { brandId: UNBRANDED_BRAND_ID, brandName: 'Unbranded / Other', isPrimary: false };
}

/**
 * Resolve identities for a normalized shopping carousel, write the Postgres drill-down
 * (ai_shopping_results) and publish the carousel's product/merchant events. Returns the resolved
 * cards so storeProductMentions can merge them with the products named in the answer.
 * Never throws, so it can run beside the main execution store. The caller passes the execution's
 * BrandResolver so product brands share one canonical universe (and cache) with text mentions.
 */
export async function storeShopping(
  ctx: ShoppingStoreContext,
  products: NormalizedShoppingProduct[],
  brandResolver: BrandResolver,
  supabase: Db,
): Promise<ResolvedCard[]> {
  if (!products.length) return [];
  const et = toTbDateTime(ctx.eventTime);

  try {
    await brandResolver.load();
    const merchantResolver = await getMerchantResolver(supabase, ctx.workspaceId);

    const productEvents: ShoppingProductEvent[] = [];
    const merchantEvents: ShoppingMerchantEvent[] = [];
    const drillRows: TablesInsert<'ai_shopping_results'>[] = [];
    const cards: ResolvedCard[] = [];

    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      const position = i + 1;
      const { brandId, brandName, isPrimary } = await resolveProductBrand(p.title, brandResolver);

      const sku = extractSku(p.title);
      const normTitle = normalizeTitle(p.title);
      const productUrl = normalizeProductUrl(p.link);
      const pid = productId(brandId, normTitle, sku, p.link);
      const stats = priceStatsFromOptions(p.priceString, p.options.map((o) => o.priceString));

      cards.push({
        productId: pid, brandId, brandName, title: p.title, position,
        price: stats.amount, currency: stats.currency, rating: p.rating, reviews: p.reviews,
        imageUrl: p.image, link: p.link, productUrl,
      });

      for (const o of p.options) {
        const dom = normalizeDomain(o.buyLink) ?? normalizeDomain(o.domain) ?? '';
        const resolved = await merchantResolver.resolve(o.website || dom, dom || null);
        if (!resolved) continue;
        const op = parsePrice(o.priceString);
        merchantEvents.push({
          execution_id: ctx.executionId,
          workspace_id: ctx.workspaceId,
          topic_id: ctx.topicId,
          prompt_id: ctx.promptId,
          platform: ctx.platform,
          country: ctx.country,
          event_time: et,
          merchant_id: resolved.merchantId,
          merchant_name: resolved.canonicalName,
          merchant_domain: resolved.primaryDomain ?? dom,
          brand_id: brandId,
          product_id: pid,
          position,
          price: op.amount,
          price_string: o.priceString,
          currency: op.currency || stats.currency,
          buy_link: o.buyLink,
        });
      }

      productEvents.push({
        execution_id: ctx.executionId,
        workspace_id: ctx.workspaceId,
        topic_id: ctx.topicId,
        prompt_id: ctx.promptId,
        platform: ctx.platform,
        country: ctx.country,
        event_time: et,
        brand_id: brandId,
        brand_name: brandName,
        detected_title: p.title,
        product_id: pid,
        product_title: p.title,
        position,
        position_bucket: positionBucket(position),
        price: stats.amount,
        price_min: stats.min,
        price_max: stats.max,
        price_string: p.priceString,
        currency: stats.currency,
        rating: p.rating,
        reviews: p.reviews,
        merchant_count: p.options.length,
        image_url: p.image,
        link: p.link,
        tag: p.tag ?? '',
        is_primary_brand: isPrimary ? 1 : 0,
      });

      drillRows.push({
        execution_id: ctx.executionId,
        workspace_id: ctx.workspaceId,
        topic_id: ctx.topicId,
        prompt_id: ctx.promptId,
        product_id: pid,
        brand_id: brandId === UNBRANDED_BRAND_ID ? null : brandId,
        product_title: p.title,
        position,
        price: stats.amount || null,
        price_min: stats.min || null,
        price_max: stats.max || null,
        price_string: p.priceString || null,
        currency: stats.currency || null,
        rating: p.rating || null,
        reviews: p.reviews || null,
        tag: p.tag,
        image_url: p.image || null,
        all_images: p.images && p.images.length ? p.images : null,
        link: p.link || null,
        product_url: productUrl,
        purchasing_options: toJson(p.options),
      });
    }

    // The seen-product registry is written by storeProductMentions, with the answer's products.
    if (drillRows.length) {
      const { error } = await supabase.from('ai_shopping_results').insert(drillRows);
      if (error) log.warn('shopping drill-down insert failed', { workspace_id: ctx.workspaceId, execution_id: ctx.executionId, error: error.message });
    }

    if (analyticsWritable()) {
      await Promise.all([
        ingest('events_shopping_products', productEvents),
        ingest('events_shopping_merchants', merchantEvents),
      ]);
    }

    return cards;
  } catch (e) {
    void log.error('shopping carousel store failed', e, { workspace_id: ctx.workspaceId, execution_id: ctx.executionId });
    return [];
  }
}
