/**
 * Normalize Bright Data's raw `shopping[]` array (ChatGPT's, and any model's that returns the same
 * shape) into typed products. Every field is coerced: Bright Data types them loosely.
 */

interface ShoppingOption {
  website: string;       // merchant label, e.g. "Macy's"
  priceString: string;   // "$244.00"
  buyLink: string;
  /** Retailer domain when the label carried one ("Decathlon IT - decathlon.it", "amazon.it"). */
  domain?: string;
  /** The card said "+ others": more retailers sit behind ChatGPT's side panel, which isn't captured. */
  more?: boolean;
}

export interface NormalizedShoppingProduct {
  title: string;
  image: string;
  images: string[];      // all_images (gallery); always includes `image` first, deduped
  link: string;          // headline product link (often the brand PDP)
  tag: string | null;    // promo / badge ("Best overall") or null
  rating: number;        // 0 if absent
  reviews: number;       // 0 if absent
  priceString: string;   // headline price string
  options: ShoppingOption[];
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}
function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
}

const DOMAIN_RE = /^(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

/** True when a label is a bare domain ("zefiropiscine.it", "Amazon.it"). */
function looksLikeDomain(s: string): boolean {
  return DOMAIN_RE.test(s.trim());
}

/**
 * Parse the merchant line ChatGPT prints under a product card. Bright Data returns it as the card's
 * `merchants` string, localized: "euronics.it + altri", "Amazon.it + others", "– Zefiro Piscine",
 * "Decathlon IT - decathlon.it + altri", "Amazon.it - Seller". Returns null when there is no name.
 */
export function parseMerchantLine(line: unknown): { website: string; domain?: string; more: boolean } | null {
  let s = str(line);
  if (!s) return null;
  // "+ altri" / "+ others" / "+ 3 more": a plus between spaces, then anything. ("Canal+" survives.)
  const plus = s.match(/(?:^|\s)\+\s*\S.*$/);
  const more = !!plus;
  if (plus) s = s.slice(0, plus.index).trim();
  s = s.replace(/^[\s\-–—|·•]+/, '').trim();
  if (!s) return null;
  const parts = s.split(/\s+[-–—|·]\s+/).map((p) => p.trim()).filter(Boolean);
  const domainPart = parts.find(looksLikeDomain);
  const name = parts[0] ?? s;
  return { website: name, domain: domainPart?.toLowerCase().replace(/^www\./, ''), more };
}

/** A raw Bright Data shopping element; any field may be missing or of another type. */
interface RawShoppingCard {
  title?: unknown; image?: unknown; all_images?: unknown; link?: unknown; tag?: unknown;
  rating?: unknown; reviews?: unknown; price?: unknown; merchants?: unknown;
  purchasing_options?: unknown;
}
interface RawPurchasingOption { website?: unknown; merchants?: unknown; price_string?: unknown; buy_link?: unknown }

/** Parse one raw Bright Data shopping element. */
function normalizeOne(raw: RawShoppingCard | null | undefined): NormalizedShoppingProduct | null {
  const title = str(raw?.title);
  if (!title) return null; // a card with no title is unusable
  const optionsRaw: Array<RawPurchasingOption | null> = Array.isArray(raw?.purchasing_options) ? raw.purchasing_options : [];
  let options: ShoppingOption[] = optionsRaw
    .map((o) => {
      const website = str(o?.website) || str(o?.merchants);
      const opt: ShoppingOption = { website, priceString: str(o?.price_string), buyLink: str(o?.buy_link) };
      if (website && looksLikeDomain(website)) opt.domain = website.toLowerCase().replace(/^www\./, '');
      return opt;
    })
    .filter((o) => o.website || o.buyLink);
  // Product cards carry no purchasing_options, only the merchant line under the card. That line is
  // the merchant ChatGPT shows for the product, so it is the card's offer, at the card's price.
  if (!options.length) {
    const m = parseMerchantLine(raw?.merchants);
    if (m) options = [{ website: m.website, priceString: str(raw?.price), buyLink: '', ...(m.domain ? { domain: m.domain } : {}), ...(m.more ? { more: true } : {}) }];
  }
  const image = str(raw?.image);
  const allImages = Array.isArray(raw?.all_images) ? raw.all_images.map(str).filter(Boolean) : [];
  const images = Array.from(new Set([image, ...allImages].filter(Boolean)));
  return {
    title,
    image,
    images,
    link: str(raw?.link),
    tag: str(raw?.tag) || null,
    rating: num(raw?.rating),
    reviews: num(raw?.reviews),
    priceString: str(raw?.price),
    options,
  };
}

/** Normalize the whole array, dropping unusable entries, preserving order (= card position). */
export function normalizeBrightdataShopping(rawShopping: unknown): NormalizedShoppingProduct[] {
  if (!Array.isArray(rawShopping)) return [];
  const out: NormalizedShoppingProduct[] = [];
  for (const raw of rawShopping) {
    const p = normalizeOne(raw);
    if (p) out.push(p);
  }
  return out;
}
