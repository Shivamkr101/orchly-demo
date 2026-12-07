import type { Db } from '@/lib/supabase/db';
import { fetchAllPages } from '@/lib/supabase/fetch-all';
import { createTtlInstanceCache } from '@/lib/cache/ttl-instance-cache';
import { isMeasureToken, productKey, productTokens, urlKey } from './tokens';

/**
 * Decides which canonical product a product the AI named IS (docs/features/shopping-visibility.md).
 *
 *   1. Catalog, by URL: the card links to a page whose normalized path equals a catalog product's link.
 *   2. Catalog, by name: within the same brand's catalog, IDF-weighted token overlap. Numbers are
 *      decisive ("600ml" vs "1l" are different products). A name must beat the runner-up by a margin,
 *      so an ambiguous name stays unmatched rather than being forced onto the wrong product.
 *   3. Another seen product of the same brand, when each name covers most of the other: "Nature Made Magnesium
 *      Glycinate" in one answer and "Nature Made Magnesium Glycinate 200 mg" in a carousel are one item.
 *
 * Candidates come from an inverted token index per brand, so a brand with thousands of products
 * scores only the few that share a word with the name.
 */

export interface MatchResult {
  canonicalId: string;
  isCatalog: boolean;
  method: 'url' | 'title' | 'sku' | 'cluster';
  score: number;
}

interface Doc {
  id: string;
  tokens: string[];
  measures: Set<string>;
  /** The title's words in order, to spot an accessory: "Charger FOR Dolphin Liberty 400". */
  order: string[];
}

/** "for" in the catalog languages. A title naming the model only after it is an accessory for it. */
const FOR_WORDS = new Set(['for', 'per', 'pour', 'fur', 'fuer', 'para', 'voor', 'til', 'dla']);

function isAccessoryFor(order: string[], query: string[]): boolean {
  const q = new Set(query);
  const firstHit = order.findIndex((t) => q.has(t));
  if (firstHit <= 0) return false;
  // Products lead with brand and model; a part names its model only deep in the title.
  if (firstHit >= 6) return true;
  for (let i = 0; i < firstHit; i++) if (FOR_WORDS.has(order[i])) return true;
  return false;
}

/** One brand's documents with IDF weights and a token -> doc index. */
class BrandIndex {
  docs = new Map<string, Doc>();
  private byToken = new Map<string, Set<string>>();
  private df = new Map<string, number>();

  add(id: string, tokens: string[], title?: string) {
    if (this.docs.has(id)) return;
    const doc: Doc = { id, tokens, measures: new Set(tokens.filter(isMeasureToken)), order: title ? productKey(title).split(' ') : [] };
    this.docs.set(id, doc);
    for (const t of tokens) {
      this.df.set(t, (this.df.get(t) ?? 0) + 1);
      let s = this.byToken.get(t);
      if (!s) this.byToken.set(t, (s = new Set()));
      s.add(id);
    }
  }

  containsAll(id: string, tokens: string[]): boolean {
    const d = this.docs.get(id);
    if (!d) return false;
    const s = new Set(d.tokens);
    return tokens.every((t) => s.has(t));
  }

  size(id: string): number {
    return this.docs.get(id)?.tokens.length ?? 0;
  }

  /** Jaccard overlap of two documents' words. */
  similarity(a: string, b: string): number {
    const da = this.docs.get(a), db = this.docs.get(b);
    if (!da || !db) return 0;
    const sb = new Set(db.tokens);
    const shared = da.tokens.filter((t) => sb.has(t)).length;
    return shared / (new Set([...da.tokens, ...db.tokens]).size || 1);
  }

  private idf(t: string): number {
    // Unseen tokens weigh as rare words: a name full of words the catalog never uses is not a match.
    return Math.log(1 + (this.docs.size + 1) / ((this.df.get(t) ?? 0) + 0.5));
  }

  /**
   * Best and runner-up candidates for a token set. score weighs how much of the query the product
   * explains (the AI shortens names); cover is the symmetric floor, min of both directions.
   */
  score(tokens: string[], exclude?: string, by: 'score' | 'cover' = 'score'): Array<{ id: string; score: number; cover: number }> {
    if (!tokens.length) return [];
    const cand = new Set<string>();
    for (const t of tokens) for (const id of this.byToken.get(t) ?? []) if (id !== exclude) cand.add(id);
    const qMeasures = tokens.filter(isMeasureToken);
    const qWeight = tokens.reduce((s, t) => s + this.idf(t), 0);
    const out: Array<{ id: string; score: number; cover: number }> = [];
    for (const id of cand) {
      const d = this.docs.get(id)!;
      const dSet = new Set(d.tokens);
      let shared = 0;
      for (const t of tokens) if (dSet.has(t)) shared += this.idf(t);
      const dWeight = d.tokens.reduce((s, t) => s + this.idf(t), 0);
      const qIn = shared / qWeight;            // how much of the AI's name the product explains
      const dIn = dWeight ? shared / dWeight : 0; // how much of the product's name the AI used
      let s = 0.7 * qIn + 0.3 * dIn;
      let cover = Math.min(qIn, dIn);
      // A quantity on both sides that disagrees is a different size or model.
      if (qMeasures.length && d.measures.size && !qMeasures.some((m) => d.measures.has(m))) { s *= 0.5; cover *= 0.5; }
      // A spare part or accessory FOR the named product is not the product.
      if (d.order.length && isAccessoryFor(d.order, tokens) && !tokens.some((t) => FOR_WORDS.has(t))) { s *= 0.4; cover *= 0.4; }
      out.push({ id, score: s, cover });
    }
    return out.sort((a, b) => b[by] - a[by]).slice(0, 2);
  }
}

const CATALOG_MIN = 0.72;
const CATALOG_MARGIN = 0.08;
const CLUSTER_MIN = 0.7; // on cover: both names explain most of each other
const NO_BRAND = '-';
/** Leading title words that are product kinds, not product lines ("Kit ...", "Robot ...", "Set ..."). */
const STOP_LINES = new Set(['kit', 'set', 'pack', 'robot', 'new', 'the', 'per', 'con', 'for', 'and', 'nuovo', 'nuova']);

export interface CatalogRow {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  title: string;
  url_key: string | null;
  skus: string[] | null;
}

export class ProductMatcher {
  private catalogByBrand = new Map<string, BrandIndex>();
  private seenByBrand = new Map<string, BrandIndex>();
  private catalogByUrl = new Map<string, string>();
  private catalogBySku = new Map<string, string>();
  private canonicalOf = new Map<string, { canonicalId: string; isCatalog: boolean }>();
  private brandKeyById = new Map<string, string>();
  /**
   * Product lines a catalog brand sells under another name: a retailer files "Dolphin SX20" under
   * Maytronics, while the AI calls the brand "Dolphin". Keyed by the first word of catalog titles.
   */
  private lineKeys = new Map<string, Set<string>>();

  constructor(private readonly ownBrandId: string | null) {}

  /** Brands group by id when known, else by normalized name (a catalog vendor we could not resolve). */
  private brandKey(brandId: string | null | undefined, brandName?: string | null): string {
    if (brandId && brandId !== '00000000-0000-0000-0000-000000000000') return brandId;
    const n = productKey(brandName);
    return n ? `name:${n}` : NO_BRAND;
  }

  addCatalog(rows: CatalogRow[]) {
    for (const r of rows) {
      const key = this.brandKey(r.brand_id, r.brand_name);
      if (r.brand_id && r.brand_name) this.brandKeyById.set(r.brand_id, key);
      let idx = this.catalogByBrand.get(key);
      if (!idx) this.catalogByBrand.set(key, (idx = new BrandIndex()));
      idx.add(r.id, productTokens(r.title, r.brand_name), r.title);
      const line = productKey(r.title).split(' ')[0];
      if (line && line.length >= 3 && !/\d/.test(line) && !STOP_LINES.has(line) && !productKey(r.brand_name).split(' ').includes(line)) {
        let s = this.lineKeys.get(line);
        if (!s) this.lineKeys.set(line, (s = new Set()));
        s.add(key);
      }
      if (r.url_key) this.catalogByUrl.set(r.url_key, r.id);
      for (const s of r.skus ?? []) if (s && s.length >= 4) this.catalogBySku.set(s.toLowerCase(), r.id);
    }
  }

  addSeen(id: string, brandId: string | null, brandName: string | null, name: string) {
    const key = this.brandKey(brandId, brandName);
    let idx = this.seenByBrand.get(key);
    if (!idx) this.seenByBrand.set(key, (idx = new BrandIndex()));
    idx.add(id, productTokens(name, brandName));
  }

  setCanonical(seenId: string, canonicalId: string, isCatalog: boolean) {
    this.canonicalOf.set(seenId, { canonicalId, isCatalog });
  }

  get catalogSize(): number {
    let n = 0;
    for (const idx of this.catalogByBrand.values()) n += idx.docs.size;
    return n;
  }

  /** Catalog product for a seen product, or null. */
  matchCatalog(p: { brandId: string | null; brandName: string | null; name: string; link?: string | null }): MatchResult | null {
    const uk = urlKey(p.link);
    if (uk && this.catalogByUrl.has(uk)) return { canonicalId: this.catalogByUrl.get(uk)!, isCatalog: true, method: 'url', score: 1 };

    for (const t of productKey(p.name).split(' ')) {
      if (t.length >= 4 && /\d/.test(t) && this.catalogBySku.has(t)) {
        return { canonicalId: this.catalogBySku.get(t)!, isCatalog: true, method: 'sku', score: 1 };
      }
    }

    const tokens = productTokens(p.name, p.brandName);
    // Same brand first. A product whose brand we could not name may still be the own brand's (the AI
    // often drops the brand inside a list about it), so the own catalog is tried at a higher bar.
    const keys: Array<{ key: string; bar: number }> = [];
    const own = this.brandKey(p.brandId, p.brandName);
    keys.push({ key: own, bar: CATALOG_MIN });
    if (p.brandId && this.brandKeyById.has(p.brandId)) keys.push({ key: this.brandKeyById.get(p.brandId)!, bar: CATALOG_MIN });
    if (own === NO_BRAND && this.ownBrandId) keys.push({ key: this.brandKeyById.get(this.ownBrandId) ?? this.ownBrandId, bar: 0.9 });
    // The AI's brand is a product line of a catalog brand ("Dolphin" -> the Maytronics catalog).
    for (const key of this.lineKeys.get(productKey(p.brandName)) ?? []) {
      if (!keys.some((k) => k.key === key)) keys.push({ key, bar: CATALOG_MIN });
    }

    for (const { key, bar } of keys) {
      const idx = this.catalogByBrand.get(key);
      if (!idx) continue;
      const [best, second] = idx.score(tokens);
      if (!best || best.score < bar) continue;
      if (!second || best.score - second.score >= CATALOG_MARGIN) {
        return { canonicalId: best.id, isCatalog: true, method: 'title', score: round(best.score) };
      }
      // Two listings that both contain every word of a specific name are variants of one product
      // ("TigerShark XL QC con Spazzole PVC" / "... Spazzole Wonder"): take the closer one.
      // "Athlete Stack Men" / "Women" are different products, not variants: the listings must be near-identical.
      if (tokens.length >= 2 && idx.containsAll(best.id, tokens) && idx.containsAll(second.id, tokens)
        && idx.size(best.id) >= 6 && idx.size(second.id) >= 6 && idx.similarity(best.id, second.id) >= 0.6) {
        return { canonicalId: best.id, isCatalog: true, method: 'title', score: round(best.score) };
      }
    }
    return null;
  }

  /** An earlier seen product of the same brand this one is the same item as (resolved to its root). */
  matchSeen(p: { seenId: string; brandId: string | null; brandName: string | null; name: string }): MatchResult | null {
    const key = this.brandKey(p.brandId, p.brandName);
    if (key === NO_BRAND) return null; // unbranded names are too generic to merge
    const idx = this.seenByBrand.get(key);
    if (!idx) return null;
    const tokens = productTokens(p.name, p.brandName);
    if (tokens.length < 2) return null;
    const [best, second] = idx.score(tokens, p.seenId, 'cover');
    if (!best || best.cover < CLUSTER_MIN || (second && best.cover - second.cover < CATALOG_MARGIN)) return null;
    const root = this.canonicalOf.get(best.id);
    return root
      ? { canonicalId: root.canonicalId, isCatalog: root.isCatalog, method: root.isCatalog ? 'title' : 'cluster', score: round(best.cover) }
      : { canonicalId: best.id, isCatalog: false, method: 'cluster', score: round(best.cover) };
  }

  /** Full decision for one seen product: catalog first, then an existing seen product. */
  resolve(p: { seenId: string; brandId: string | null; brandName: string | null; name: string; link?: string | null }): MatchResult | null {
    return this.matchCatalog(p) ?? this.matchSeen(p);
  }

  existing(seenId: string) {
    return this.canonicalOf.get(seenId) ?? null;
  }
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

/** Every row, uncapped: the matcher must see the whole workspace, however large. */
function fetchAll<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  return fetchAllPages(q, { maxRows: Number.POSITIVE_INFINITY });
}

/** Load a workspace's catalog, seen products and existing matches into a matcher. */
async function loadProductMatcher(db: Db, workspaceId: string, ownBrandId: string | null): Promise<ProductMatcher> {
  const [catalog, seen, matches] = await Promise.all([
    fetchAll<CatalogRow>((a, b) => db.from('shopping_catalog_products')
      .select('id, brand_id, brand_name, title, url_key, skus')
      .eq('workspace_id', workspaceId).eq('is_active', true).order('id').range(a, b)),
    fetchAll<{ id: string; brand_id: string | null; brand_name: string | null; display_title: string }>((a, b) => db.from('shopping_products')
      .select('id, brand_id, brand_name, display_title')
      .eq('workspace_id', workspaceId).order('first_seen_at').order('id').range(a, b)),
    fetchAll<{ product_id: string; canonical_id: string; is_catalog: boolean }>((a, b) => db.from('shopping_product_matches')
      .select('product_id, canonical_id, is_catalog')
      .eq('workspace_id', workspaceId).order('product_id').range(a, b)),
  ]);
  const m = new ProductMatcher(ownBrandId);
  m.addCatalog(catalog);
  for (const s of seen) m.addSeen(s.id, s.brand_id, s.brand_name, s.display_title);
  for (const x of matches) m.setCanonical(x.product_id, x.canonical_id, x.is_catalog);
  return m;
}

// Ingest reuses one matcher per workspace for a minute, like the brand and merchant resolvers.
const cache = createTtlInstanceCache<ProductMatcher>(60_000);
export function getProductMatcher(db: Db, workspaceId: string, ownBrandId: string | null) {
  return cache(workspaceId, () => loadProductMatcher(db, workspaceId, ownBrandId));
}
