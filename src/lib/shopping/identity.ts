import { v5 as uuidv5 } from 'uuid';
import { normalizeName } from '@/lib/brand-identity/normalize';

/**
 * Product & brand identity helpers for shopping cards.
 *
 * Brand attribution (in store.ts) is: longest known-brand-name prefix of the title (incl. discovered),
 * else a conservative leading-token fallback resolved into a discovered brand, else "Unbranded / Other".
 * Product identity is deterministic so the same product dedupes across executions/models without an LLM
 * or embeddings (pgvector clustering is deferred to phase 2). See docs/features/shopping-visibility.md.
 */

// Fixed namespace for uuidv5 product ids (random constant, never changes).
const PRODUCT_NS = 'b7c8f1e2-9a3d-4c5e-8f10-2a4b6c8d0e1f';

export const UNBRANDED_BRAND_ID = '00000000-0000-0000-0000-000000000000';

/** Generic product/category words that never start a brand — used to bound the fallback token. */
const GENERIC_HEAD_WORDS = new Set([
  'the', 'best', 'top', 'new', 'premium', 'classic', 'original', 'pro', 'plus', 'mens', 'womens',
  'unisex', 'kids', 'set', 'pack', 'bundle',
]);

/**
 * Normalize a product title for identity: reuse brand name normalization (lowercase, strip
 * punctuation/suffixes, collapse whitespace). Stable key for dedup.
 */
export function normalizeTitle(title?: string | null): string {
  return normalizeName(title) ?? '';
}

/**
 * Extract a model / SKU token from a title when one is obviously present:
 *   "Ray Ban Wayfarer RB2140" -> "rb2140", "Oakley FLAK 2.0 XL" -> "flak 2.0 xl".
 * Conservative: only alphanumeric codes with a digit. Returns null when none found.
 */
export function extractSku(title?: string | null): string | null {
  const t = (title ?? '').trim();
  if (!t) return null;
  // model-code: token containing letters AND digits (RB2140, BB2, D.O.N), optionally with version suffix
  const m = t.match(/\b([A-Za-z]{1,5}[-.]?\d[\dA-Za-z.-]*(?:\s+\d+(?:\.\d+)?\s*[A-Za-z]{0,3})?)\b/);
  if (!m) return null;
  const sku = m[1].toLowerCase().replace(/\s+/g, ' ').trim();
  return sku.length >= 2 ? sku : null;
}

/**
 * Conservative fallback brand guess when no known brand matched: the leading 1–2 capitalized tokens,
 * stopping at the first lowercase or generic word. Returns null when the head looks generic.
 *   "Knockaround Premiums Polarized Sunglasses" -> "Knockaround"
 *   "Athletic Works High Density Foam Roller"   -> "Athletic Works"
 *   "wireless earbuds pro"                        -> null
 */
export function extractFallbackBrandToken(title?: string | null): string | null {
  const t = (title ?? '').trim();
  if (!t) return null;
  const tokens = t.split(/\s+/);
  const picked: string[] = [];
  for (let i = 0; i < Math.min(tokens.length, 2); i++) {
    const tok = tokens[i];
    const word = tok.replace(/[^A-Za-z0-9]/g, '');
    if (!word) break;
    const isCapitalized = /^[A-Z0-9]/.test(tok); // leading uppercase or all-caps/number
    if (!isCapitalized) break;
    if (GENERIC_HEAD_WORDS.has(word.toLowerCase())) break;
    picked.push(tok);
    // a single distinctive token (Oakley, SUNSKI) is usually enough; only extend to a 2nd
    // capitalized token if the first is short or looks like an adjective ("Athletic Works").
    if (picked.length === 1 && word.length >= 6 && i + 1 < tokens.length && /^[a-z]/.test(tokens[i + 1])) break;
  }
  const candidate = picked.join(' ').trim();
  return candidate && normalizeName(candidate) ? candidate : null;
}

/**
 * Normalize a product PDP link to a stable identity key: lowercase host (strip www), keep the path,
 * drop the query string (utm_source, variant, tracking) and hash, drop a trailing slash.
 * Returns null when there's no usable URL.
 */
/**
 * Hosts whose links are not a product page. ChatGPT links every card to
 * `chatgpt.com/?hints=search&q=<title>`; keyed as a URL, all of them would become ONE product id.
 */
const NON_PRODUCT_HOSTS = new Set(['chatgpt.com', 'chat.openai.com', 'openai.com']);

export function normalizeProductUrl(link?: string | null): string | null {
  const raw = (link ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (NON_PRODUCT_HOSTS.has(host)) return null;
    const path = u.pathname.replace(/\/+$/, '');
    const key = `${host}${path}`;
    return key && key !== host ? key : host || null;
  } catch {
    return null;
  }
}

/**
 * Deterministic canonical product id. The canonical PDP link is the strongest identity (the same
 * product → same link across runs), so prefer it; otherwise fall back to brand + SKU/title.
 */
export function productId(brandId: string, normalizedTitle: string, sku?: string | null, link?: string | null): string {
  const url = normalizeProductUrl(link);
  if (url) return uuidv5(`url:${url}`, PRODUCT_NS);
  const key = `${brandId}:${sku && sku.length >= 2 ? `sku:${sku}` : normalizedTitle}`;
  return uuidv5(key, PRODUCT_NS);
}

/** Bucket a 1-based card position into the Position Frequency slots. */
export function positionBucket(position: number): 'first' | 'second' | 'third' | '4plus' | 'unknown' {
  if (position === 1) return 'first';
  if (position === 2) return 'second';
  if (position === 3) return 'third';
  if (position >= 4) return '4plus';
  return 'unknown';
}
