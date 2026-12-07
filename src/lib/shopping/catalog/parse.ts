/**
 * Catalog sources (Shopify, Orchly CSV, Google Merchant feed) into one normalized shape
 * (docs/features/shopping-visibility.md).
 */

import { safeFetch } from '@/lib/security/safe-fetch';

export interface CatalogItem {
  externalKey: string;
  title: string;
  brand: string;
  description?: string;
  price?: number;      // lowest variant
  priceMax?: number;   // highest variant
  currency?: string;
  link?: string;
  imageUrl?: string;
  skus: string[];
  variantCount: number;
  categories: string[]; // category paths, "Parent > Child"
}

export interface ParsedCatalog {
  items: CatalogItem[];
  warnings: string[];
  currency?: string;
}

// Delimited text (RFC 4180): quoted fields, doubled quotes, newlines inside quotes, BOM.

export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.slice(0, src.indexOf('\n') === -1 ? src.length : src.indexOf('\n'));
  const delim = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0)
    ? '\t'
    : (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

/** Rows as objects keyed by a normalized header ("Image Link", "image_link", "imageLink" -> "imagelink"). */
function toRecords(text: string): Array<Record<string, string>> {
  const rows = parseDelimited(text);
  if (rows.length < 2) return [];
  const header = rows[0].map(headerKey);
  return rows.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => { if (h) o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}

function headerKey(h: string): string {
  return h.trim().toLowerCase().replace(/^g:/, '').replace(/[^a-z0-9]/g, '');
}

/** "59.00", "59,00 EUR", "USD 59.00" -> { amount, currency } */
export function parseMoney(raw?: string | null): { amount?: number; currency?: string } {
  const s = (raw ?? '').trim();
  if (!s) return {};
  const cur = s.match(/\b([A-Z]{3})\b/)?.[1] ?? (s.includes('€') ? 'EUR' : s.includes('£') ? 'GBP' : s.includes('$') ? 'USD' : undefined);
  const num = s.replace(/[^\d.,]/g, '');
  if (!num) return { currency: cur };
  const lastComma = num.lastIndexOf(','), lastDot = num.lastIndexOf('.');
  let n = num;
  if (lastComma > lastDot) n = num.replace(/\./g, '').replace(',', '.');
  else n = num.replace(/,/g, '');
  const amount = parseFloat(n);
  return { amount: Number.isFinite(amount) && amount > 0 ? amount : undefined, currency: cur };
}

function splitPath(raw?: string): string[] {
  const s = (raw ?? '').trim();
  if (!s) return [];
  // A feed may list several paths separated by "," or "|" in product_type; the first is the main one.
  return s.split(/\s*\|\s*/).map((p) => p.split(/\s*>\s*/).filter(Boolean).join(' > ')).filter(Boolean);
}

// Orchly / Peec CSV

/**
 * title and brand required; description, price, currency, link, imageLink, category ("Parent >
 * Child"). The same columns Peec uses, so their export imports as is.
 */
export function parseOrchlyCsv(text: string): ParsedCatalog {
  const recs = toRecords(text);
  const warnings: string[] = [];
  if (!recs.length) return { items: [], warnings: ['The file has no rows under the header.'] };
  if (!('title' in recs[0]) || !('brand' in recs[0])) {
    return { items: [], warnings: ['The file needs a "title" and a "brand" column.'] };
  }
  const items: CatalogItem[] = [];
  let skipped = 0;
  for (const r of recs) {
    if (!r.title || !r.brand) { skipped++; continue; }
    const money = parseMoney(r.price);
    items.push({
      externalKey: r.id || r.sku || `${r.brand.toLowerCase()}|${r.title.toLowerCase()}`,
      title: r.title,
      brand: r.brand,
      description: r.description || undefined,
      price: money.amount,
      priceMax: money.amount,
      currency: (r.currency || money.currency || '').toUpperCase() || undefined,
      link: r.link || undefined,
      imageUrl: r.imagelink || r.image || undefined,
      skus: r.sku ? [r.sku] : [],
      variantCount: 1,
      categories: splitPath(r.category),
    });
  }
  if (skipped) warnings.push(`${skipped} row${skipped === 1 ? '' : 's'} had no title or brand and were skipped.`);
  return { items: dedupe(items), warnings };
}

// Google Merchant Center feed

/**
 * A Merchant Center feed (CSV, TSV or JSON). Variants sharing item_group_id become one product;
 * price is "59.00 USD"; categories from product_type, else google_product_category.
 */
export function parseMerchantFeed(text: string): ParsedCatalog {
  const trimmed = text.trim();
  let recs: Array<Record<string, string>>;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const json: unknown = JSON.parse(trimmed);
    const wrapped = (json ?? {}) as { resources?: unknown; products?: unknown; items?: unknown };
    const list = Array.isArray(json) ? json : wrapped.resources ?? wrapped.products ?? wrapped.items ?? [];
    const arr: unknown[] = Array.isArray(list) ? list : [];
    recs = arr.map((o) => {
      const r: Record<string, string> = {};
      for (const [k, v] of Object.entries(o ?? {})) {
        r[headerKey(k)] = typeof v === 'object' && v && 'value' in v
          ? `${(v as { value: unknown }).value} ${(v as { currency?: unknown }).currency ?? ''}`.trim()
          : Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');
      }
      return r;
    });
  } else {
    recs = toRecords(text);
  }
  if (!recs.length) return { items: [], warnings: ['The feed has no products.'] };
  if (!('title' in recs[0])) return { items: [], warnings: ['This does not look like a Merchant Center feed: there is no "title" column.'] };

  // Variants share item_group_id: one product, price range across them.
  const groups = new Map<string, Array<Record<string, string>>>();
  for (const r of recs) {
    if (!r.title) continue;
    const key = r.itemgroupid || r.id || r.title;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const items: CatalogItem[] = [];
  let noBrand = 0;
  for (const [key, rows] of groups) {
    const first = rows[0];
    const prices = rows.map((r) => parseMoney(r.saleprice || r.price)).filter((m) => m.amount);
    const brand = first.brand || '';
    if (!brand) noBrand++;
    items.push({
      externalKey: key,
      title: rows.length > 1 ? commonTitle(rows.map((r) => r.title)) : first.title,
      brand,
      description: first.description || undefined,
      price: prices.length ? Math.min(...prices.map((p) => p.amount!)) : undefined,
      priceMax: prices.length ? Math.max(...prices.map((p) => p.amount!)) : undefined,
      currency: prices.find((p) => p.currency)?.currency,
      link: first.link || undefined,
      imageUrl: first.imagelink || undefined,
      skus: [...new Set(rows.flatMap((r) => [r.id, r.mpn, r.gtin].filter(Boolean)))],
      variantCount: rows.length,
      categories: splitPath(first.producttype).slice(0, 1).concat(first.producttype ? [] : splitPath(first.googleproductcategory).slice(0, 1)),
    });
  }
  const warnings = noBrand ? [`${noBrand} product${noBrand === 1 ? '' : 's'} had no brand; they are matched against any brand.`] : [];
  return { items, warnings };
}

/** The words every variant title shares, in order ("Whey Vanilla 1kg", "Whey Chocolate 1kg" -> "Whey 1kg"). */
function commonTitle(titles: string[]): string {
  const [head, ...rest] = titles.map((t) => t.split(/\s+/));
  const common = head.filter((w) => rest.every((r) => r.includes(w)));
  return common.length >= 2 ? common.join(' ') : titles[0];
}

// Shopify storefront

const UA = 'Mozilla/5.0 (compatible; OrchlyBot/1.0; +https://orchly.ai)';
const SHOPIFY_MAX_PAGES = 100; // 25,000 products

/** Tags that are merchandising or tooling, never a category. */
const NOISE_TAG = /(promo|sale|discount|aktion|bestseller|best-seller|new|neu|crm|klaviyo|review|exclude|excl|only|hidden|draft|entwurf|test|feed|google|meta|gift|gutschein|voucher|deposit|pfand|card|^all$|^\d+(\.\d+)?$|^[a-z]{2}_)/i;
const MIN_CATEGORY_PRODUCTS = 3;

/**
 * The store's https origin. Only a public hostname: this address is fetched from our servers, so an IP
 * literal, localhost or an internal name is refused rather than requested.
 */
export function storeOrigin(input: string): string {
  const s = input.trim().replace(/\/+$/, '');
  const u = new URL(s.includes('://') ? s : `https://${s}`);
  const host = u.hostname.toLowerCase();
  const internal = !host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')
    || /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host);
  if (internal) throw new Error('Enter your store\'s public address.');
  return `https://${host}`;
}

/** The fields of Shopify's public /products.json the import reads. */
interface ShopifyProduct {
  id: number | string;
  title?: string | null;
  vendor?: string | null;
  body_html?: string | null;
  handle?: string;
  product_type?: string | null;
  tags?: string[] | string | null;
  images?: Array<{ src?: string }>;
  variants?: Array<{ price?: string | number | null; sku?: string | null; featured_image?: { src?: string } | null }>;
}
interface ShopifyPage { products?: ShopifyProduct[] }

/** A store product before categories are decided across the store. */
type StoreItem = CatalogItem & { _type: string; _tags: string[] };

/**
 * The store's public /products.json (250 a page) plus /meta.json for currency. Categories come from
 * product_type, else the store's tags that look like categories.
 */
export async function fetchShopifyCatalog(domain: string, onPage?: (n: number) => void): Promise<ParsedCatalog> {
  let origin = storeOrigin(domain);
  const get = async (path: string) => {
    // safeFetch resolves and pins the address and re-checks every redirect hop, so neither a DNS
    // answer nor a redirect can point it at an internal host. 50 MB: a 250-product page is large.
    const res = await safeFetch(
      `${origin}${path}`,
      { headers: { 'User-Agent': UA, Accept: 'application/json' }, redirect: 'follow' },
      { timeoutMs: 20_000, maxBytes: 50 * 1024 * 1024 },
    );
    // A bare domain often redirects to www; keep the final origin.
    if (res.url) origin = storeOrigin(res.url);
    return res;
  };

  const first = await get('/products.json?limit=250&page=1');
  const type = first.headers.get('content-type') ?? '';
  if (!first.ok || !type.includes('json')) {
    throw new Error(`We could not read a Shopify catalog at ${origin}. Check the address, or upload a CSV instead.`);
  }
  const products: ShopifyProduct[] = [...((await first.json() as ShopifyPage).products ?? [])];
  onPage?.(products.length);
  for (let page = 2; page <= SHOPIFY_MAX_PAGES && products.length === (page - 1) * 250; page++) {
    const res = await get(`/products.json?limit=250&page=${page}`);
    if (!res.ok) break;
    const batch = (await res.json() as ShopifyPage).products ?? [];
    products.push(...batch);
    onPage?.(products.length);
    if (batch.length < 250) break;
  }

  let currency: string | undefined;
  try {
    const meta = await get('/meta.json');
    if (meta.ok) currency = (await meta.json() as { currency?: string }).currency;
  } catch { /* currency stays unknown */ }

  const items: StoreItem[] = products.map((p): StoreItem => {
    const prices = (p.variants ?? []).map((v) => parseFloat(String(v.price))).filter((n) => n > 0);
    return {
      externalKey: String(p.id),
      title: String(p.title ?? '').trim(),
      brand: String(p.vendor ?? '').trim(),
      description: stripHtml(p.body_html).slice(0, 2000) || undefined,
      price: prices.length ? Math.min(...prices) : undefined,
      priceMax: prices.length ? Math.max(...prices) : undefined,
      currency,
      link: `${origin}/products/${p.handle}`,
      imageUrl: p.images?.[0]?.src ?? (p.variants ?? []).find((v) => v.featured_image?.src)?.featured_image?.src,
      skus: [...new Set<string>((p.variants ?? []).map((v) => String(v.sku ?? '')).filter(Boolean))],
      variantCount: (p.variants ?? []).length || 1,
      categories: [],
      // Categories are decided below, across the whole store.
      _type: String(p.product_type ?? '').trim(),
      _tags: (Array.isArray(p.tags) ? p.tags : String(p.tags ?? '').split(',')).map((t) => t.trim()).filter(Boolean),
    };
  }).filter((i) => i.title);

  return { items: applyStoreCategories(items), warnings: [], currency };
}

/**
 * Categories for a Shopify store. product_type when it reads as a category; stores that leave it empty
 * (common) keep their categories in tags. Either way a label counts only when it is not merchandising
 * or tooling noise ("nodiscount", "giftcard", "klaviyo"), names no brand of the store, and covers
 * between 3 products and 60% of the store. Products may sit in several categories, as tags do.
 */
function applyStoreCategories(items: StoreItem[]): CatalogItem[] {
  const count = (pick: (i: StoreItem) => string[]) => {
    const m = new Map<string, number>();
    for (const i of items) for (const t of new Set(pick(i).map((x) => x.toLowerCase()))) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  };
  const types = count((i) => (i._type ? [i._type] : []));
  const tags = count((i) => i._tags);
  const vendors = [...new Set(items.map((i) => i.brand.toLowerCase()).filter((b) => b.length >= 2))];
  const cap = Math.max(MIN_CATEGORY_PRODUCTS, Math.floor(items.length * 0.6));
  const ok = (label: string, counts: Map<string, number>) => {
    const t = label.toLowerCase();
    const n = counts.get(t) ?? 0;
    return !NOISE_TAG.test(t) && n >= MIN_CATEGORY_PRODUCTS && n <= cap && !vendors.some((v) => t.split(/[-_\s]+/).includes(v));
  };
  return items.map(({ _type, _tags, ...item }) => ({
    ...item,
    categories: _type && ok(_type, types)
      ? [_type]
      : [...new Set(_tags.filter((t) => ok(t, tags)).map(titleCaseTag))],
  }));
}

function titleCaseTag(t: string): string {
  return t.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

function stripHtml(html?: string | null): string {
  return String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function dedupe(items: CatalogItem[]): CatalogItem[] {
  const m = new Map<string, CatalogItem>();
  for (const i of items) m.set(i.externalKey, i);
  return [...m.values()];
}
