/**
 * Text keys for product names. Unicode-aware on purpose: catalogs are multilingual ("Magnesiumbisglycinat
 * Kapseln", "Nährstoffe") and the brand-name normalizer keeps ASCII only, which would split "nährstoffe"
 * into "n hrstoffe". Diacritics fold (ä -> a) so "Nahrstoffe" and "Nährstoffe" agree.
 */

const STOPWORDS = new Set([
  // en
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'by', 'of', 'in', 'on', 'to', 'from', 'new', 'best',
  // de / fr / es / it / nl (the common connective words only)
  'und', 'mit', 'fur', 'für', 'der', 'die', 'das', 'von', 'et', 'avec', 'pour', 'le', 'la', 'les', 'de',
  'y', 'con', 'para', 'el', 'e', 'il', 'per', 'en', 'met', 'voor', 'het',
]);

/** Lowercase, fold diacritics, keep letters and digits of any script, collapse whitespace. */
export function productKey(input?: string | null): string {
  if (!input) return '';
  return input
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[‘’'`]/g, '')
    // join a number to its unit so "200 mg" and "200mg" are one token
    .replace(/(\d)[\s-]+(mg|g|kg|ml|l|oz|lb|lbs|ct|pcs|caps|tabs|mm|cm|in|gb|tb)\b/g, '$1$2')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Distinct meaningful tokens of a name, minus stopwords and the given brand tokens. */
export function productTokens(name?: string | null, brandName?: string | null): string[] {
  const brand = new Set(productKey(brandName).split(' ').filter(Boolean));
  const out = new Set<string>();
  for (const t of productKey(name).split(' ')) {
    if (!t || STOPWORDS.has(t) || brand.has(t)) continue;
    if (t.length === 1 && !/\d/.test(t)) continue;
    out.add(t);
  }
  return [...out];
}

/** Tokens that carry a quantity ("600ml", "200mg", "2.0"): a mismatch here means a different product. */
export function isMeasureToken(t: string): boolean {
  return /\d/.test(t);
}

/**
 * Normalize a product page URL to a stable key: host without www + path, no query/hash, no trailing
 * slash. Shopify pages reached through a collection ("/collections/x/products/handle") collapse to
 * "/products/handle", which is how the catalog stores them.
 */
export function urlKey(link?: string | null): string | null {
  const raw = (link ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let path = decodeURIComponent(u.pathname).replace(/\/+$/, '').toLowerCase();
    const shopify = path.match(/\/products\/([^/]+)$/);
    if (shopify) path = `/products/${shopify[1]}`;
    return path ? `${host}${path}` : null;
  } catch {
    return null;
  }
}
