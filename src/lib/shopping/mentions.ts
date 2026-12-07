import type { Db } from '@/lib/supabase/db';
import type { BrandResolver } from '@/lib/brand-identity/resolver';
import type { DetectedProduct } from '@/lib/ai-visibility/analysis-service/grounded-detector';
import { analyticsWritable, ingest } from '@/lib/analytics/write';
import { bumpShoppingDataVersion } from './data-version';
import { toTbDateTime, type ProductMentionEvent, type ProductDimRow } from '@/lib/tinybird/events';
import { productId, UNBRANDED_BRAND_ID } from './identity';
import { log } from '@/lib/log';
import type { TablesInsert } from '@/types/database';
import { parsePrice } from './price';
import { productKey, productTokens } from './products/tokens';
import { getProductMatcher } from './products/matcher';
import { matchDimRow } from './catalog/sync';
import type { ResolvedCard, ShoppingStoreContext } from './store';

/**
 * One row per product per answer (docs/features/shopping-visibility.md).
 *
 * Merges the products the answer text names (grounded detector) with the carousel's cards: a card
 * that is the same item as a named product (same brand, most of the words) becomes one row with
 * source 'both'. Ranking: the answer's order first (its top pick is #1), then carousel-only cards in
 * card order; an answer without named products ranks by card order alone.
 *
 * Every product is registered in shopping_products (the seen registry), matched to the catalog or to
 * an earlier seen product of its brand, and published to events_product_mentions. Non-throwing.
 */

const COUNTRY_CURRENCY: Record<string, string> = {
  US: 'USD', GB: 'GBP', UK: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', IN: 'INR', JP: 'JPY', CH: 'CHF',
  SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', BR: 'BRL', MX: 'MXN', SG: 'SGD', AE: 'AED', ZA: 'ZAR',
  DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', AT: 'EUR', BE: 'EUR', IE: 'EUR', PT: 'EUR', FI: 'EUR',
};

interface Row {
  productId: string;
  brandId: string;
  brandName: string;
  name: string;
  source: 'answer' | 'carousel' | 'both';
  price: number;
  currency: string;
  rating: number;
  reviews: number;
  imageUrl: string;
  link: string;
  productUrl: string | null;
  context: string;
  rank: number;
}

export async function storeProductMentions(
  ctx: ShoppingStoreContext,
  cards: ResolvedCard[],
  answer: DetectedProduct[],
  resolver: BrandResolver,
  db: Db,
): Promise<number> {
  if (!cards.length && !answer.length) return 0;
  try {
    await resolver.load();
    const ownBrandId = resolver.getOwnBrandId();
    const fallbackCurrency = COUNTRY_CURRENCY[(ctx.country || 'US').toUpperCase()] ?? 'USD';

    // Products named in the answer
    const named: Row[] = [];
    for (const p of answer) {
      let brandId = UNBRANDED_BRAND_ID;
      let brandName = '';
      const byName = resolver.matchLongestNamePrefix(p.name);
      // The model sometimes returns the product name as its brand; the first word is the brand then
      // ("Henry Tropi-Cool Roof Coating" -> "Henry", "TEX-COTE COOLWALL" -> "TEX-COTE").
      const brandGuess = productKey(p.brand) === productKey(p.name) ? p.name.split(/\s+/)[0].replace(/[®™©]/g, '') : p.brand;
      const resolved = byName ? null : brandGuess ? await resolver.resolve(brandGuess, null) : null;
      if (byName) { brandId = byName; brandName = resolver.getBrand(byName)?.canonicalName ?? p.brand; }
      else if (resolved) { brandId = resolved.brandId; brandName = resolved.canonicalName; }
      const price = parsePrice(p.priceText);
      named.push({
        productId: productId(brandId, productKey(p.name)),
        brandId, brandName, name: p.name, source: 'answer',
        price: price.amount, currency: price.amount ? price.currency || fallbackCurrency : '',
        rating: p.rating, reviews: 0, imageUrl: '', link: '', productUrl: null,
        context: p.evidence, rank: p.rank,
      });
    }

    // Carousel cards: merge into a named product when they are the same item
    const extra: Row[] = [];
    for (const c of cards) {
      const hit = named.find((n) => n.source === 'answer' && n.brandId === c.brandId && sameItem(n.name, c.title, c.brandName));
      if (hit) {
        hit.source = 'both';
        hit.productId = c.productId; // the card's id carries the product page and image
        hit.imageUrl = c.imageUrl;
        hit.link = c.link;
        hit.productUrl = c.productUrl;
        if (!hit.price && c.price) { hit.price = c.price; hit.currency = c.currency || fallbackCurrency; }
        if (!hit.rating) hit.rating = c.rating;
        hit.reviews = c.reviews;
        continue;
      }
      extra.push({
        productId: c.productId, brandId: c.brandId, brandName: c.brandName, name: c.title, source: 'carousel',
        price: c.price, currency: c.price ? c.currency || fallbackCurrency : '', rating: c.rating, reviews: c.reviews,
        imageUrl: c.imageUrl, link: c.link, productUrl: c.productUrl, context: '', rank: 0,
      });
    }
    const rows = dedupe([...named.sort((a, b) => a.rank - b.rank), ...extra]);
    rows.forEach((r, i) => (r.rank = i + 1));

    // Seen registry
    const now = new Date().toISOString();
    // One upsert per column set: a bulk upsert fills columns a row lacks with NULL, which would
    // wipe an image or page link an earlier answer recorded.
    const groups = new Map<string, TablesInsert<'shopping_products'>[]>();
    for (const r of rows) {
      const rec: TablesInsert<'shopping_products'> = {
        id: r.productId,
        workspace_id: ctx.workspaceId,
        brand_id: r.brandId === UNBRANDED_BRAND_ID ? null : r.brandId,
        brand_name: r.brandName || null,
        normalized_title: productKey(r.name),
        display_title: r.name,
        last_seen_at: now,
        ...(r.imageUrl ? { image_url: r.imageUrl } : {}),
        ...(r.productUrl ? { product_url: r.productUrl } : {}),
        ...(r.source !== 'carousel' ? { seen_in_answer: true } : {}),
        ...(r.source !== 'answer' ? { seen_in_carousel: true } : {}),
      };
      const sig = Object.keys(rec).join(',');
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig)!.push(rec);
    }
    for (const g of groups.values()) {
      const { error } = await db.from('shopping_products').upsert(g, { onConflict: 'id' });
      if (error) log.warn('shopping seen-registry upsert failed', { workspace_id: ctx.workspaceId, execution_id: ctx.executionId, error: error.message });
    }

    // Identity: new seen products are matched once, here; the catalog sync re-derives all
    const matcher = await getProductMatcher(db, ctx.workspaceId, ownBrandId);
    const matches: TablesInsert<'shopping_product_matches'>[] = [];
    const dims: ProductDimRow[] = [];
    const version = Date.now();
    const catalogHit = new Set<string>();
    for (const r of rows) {
      const known = matcher.existing(r.productId);
      if (known) { if (known.isCatalog) catalogHit.add(r.productId); continue; }
      const m = matcher.resolve({ seenId: r.productId, brandId: r.brandId, brandName: r.brandName, name: r.name, link: r.link });
      if (m) {
        matcher.setCanonical(r.productId, m.canonicalId, m.isCatalog);
        if (m.isCatalog) catalogHit.add(r.productId);
        matches.push({ workspace_id: ctx.workspaceId, product_id: r.productId, canonical_id: m.canonicalId, is_catalog: m.isCatalog, method: m.method, score: m.score, updated_at: now });
        // Title/categories of a catalog match are filled by the next catalog sync; the mapping is what counts now.
        dims.push(matchDimRow(ctx.workspaceId, r.productId, m, undefined, version));
      }
      matcher.addSeen(r.productId, r.brandId, r.brandName, r.name);
    }
    if (matches.length) {
      const { error } = await db.from('shopping_product_matches').upsert(matches, { onConflict: 'workspace_id,product_id', ignoreDuplicates: true });
      if (error) log.warn('shopping product match upsert failed', { workspace_id: ctx.workspaceId, execution_id: ctx.executionId, error: error.message });
    }

    // Publish
    const et = toTbDateTime(ctx.eventTime);
    const events: ProductMentionEvent[] = rows.map((r) => ({
      execution_id: ctx.executionId,
      workspace_id: ctx.workspaceId,
      topic_id: ctx.topicId,
      prompt_id: ctx.promptId,
      platform: ctx.platform,
      country: ctx.country,
      event_time: et,
      product_id: r.productId,
      brand_id: r.brandId,
      brand_name: r.brandName,
      product_name: r.name.slice(0, 300),
      position: r.rank,
      source: r.source,
      mentioned_price: r.price || 0,
      currency: r.currency,
      rating: r.rating || 0,
      reviews: r.reviews || 0,
      image_url: r.imageUrl,
      context: r.context.slice(0, 300),
      is_own: r.brandId === ownBrandId || catalogHit.has(r.productId) ? 1 : 0,
    }));
    if (analyticsWritable()) {
      await Promise.all([ingest('events_product_mentions', events), ingest('dim_shopping_products', dims)]);
    }
    return events.length;
  } catch (e) {
    void log.error('shopping product mentions failed', e, { workspace_id: ctx.workspaceId, execution_id: ctx.executionId });
    return 0;
  } finally {
    // Runs last in the shopping ingest (after storeShopping's cards), so one bump covers both.
    if (analyticsWritable()) await bumpShoppingDataVersion(ctx.workspaceId);
  }
}

/** Same item: the shorter name's words are (nearly) all in the longer one. */
export function sameItem(a: string, b: string, brand: string): boolean {
  const ta = productTokens(a, brand), tb = new Set(productTokens(b, brand));
  if (!ta.length || !tb.size) return false;
  const [short, long] = ta.length <= tb.size ? [ta, tb] : [[...tb], new Set(ta)];
  const shared = short.filter((t) => long.has(t)).length;
  return shared / short.length >= 0.75;
}

/** Two rows that resolved to one seen id (a card and a name) are one product in this answer. */
function dedupe(rows: Row[]): Row[] {
  const seen = new Map<string, Row>();
  for (const r of rows) {
    const prev = seen.get(r.productId);
    if (!prev) { seen.set(r.productId, r); continue; }
    if (prev.source !== r.source) prev.source = 'both';
    prev.imageUrl ||= r.imageUrl;
    prev.price ||= r.price;
  }
  return [...seen.values()];
}
