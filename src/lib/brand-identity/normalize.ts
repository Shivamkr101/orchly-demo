import { parse } from 'tldts';

/**
 * Brand identity normalization helpers.
 *
 * These mirror the Postgres functions brand_normalize_domain / brand_normalize_name, but the
 * domain side is smarter here (uses the public-suffix list via tldts to collapse subdomains to
 * the registrable domain, e.g. app.hubspot.com -> hubspot.com, blog.foo.co.uk -> foo.co.uk).
 *
 * IMPORTANT: identity is never derived from a guessed domain. These functions only normalize
 * domains we actually observed (citation sources, configured brand URLs).
 */

/** Hosts that are shared platforms — collapsing to their registrable domain would merge unrelated brands. */
const PLATFORM_HOSTS = new Set([
  'myshopify.com',
  'substack.com',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'notion.site',
  'github.io',
  'webflow.io',
  'wixsite.com',
  'square.site',
  'gumroad.com',
  'beehiiv.com',
]);

/**
 * Normalize a domain to its registrable form (eTLD+1), lowercased, no protocol/www/path.
 * Returns null for empty/invalid input. For platform-hosted subdomains, keeps the full hostname
 * so two tenants on the same platform don't merge.
 */
export function normalizeDomain(input?: string | null): string | null {
  if (!input) return null;
  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  const parsed = parse(raw.includes('://') ? raw : `https://${raw}`);
  const host = parsed.hostname?.replace(/^www\./, '') ?? null;
  if (!host) {
    // Not a parseable hostname; fall back to a coarse strip so we still get a stable key.
    const coarse = raw.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    return coarse || null;
  }

  const registrable = parsed.domain?.replace(/^www\./, '') ?? null;
  if (registrable && PLATFORM_HOSTS.has(registrable)) {
    return host; // keep subdomain for shared platforms
  }
  return registrable ?? host;
}

const GENERIC_NAME_SUFFIXES =
  /\b(inc|inc\.|llc|ltd|ltd\.|limited|corp|corp\.|co|co\.|gmbh|plc|pvt|private|company|holdings)\b/gi;

/**
 * Normalize a brand name for alias matching: lowercase, collapse whitespace, strip common
 * corporate suffixes and surrounding punctuation. Returns null for empty input.
 * Keeps internal tokens like "ai", "crm" because they can be meaningful, but matching is
 * done after this normalization so "HubSpot CRM" and "hubspot crm" align.
 */
export function normalizeName(input?: string | null): string | null {
  if (!input) return null;
  let s = input.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/[‘’'`]/g, '');         // drop apostrophes
  s = s.replace(GENERIC_NAME_SUFFIXES, ' ');
  s = s.replace(/[^a-z0-9]+/g, ' ').trim();        // non-alphanumerics -> space
  s = s.replace(/\s+/g, ' ');
  return s || null;
}

/** A stricter "slug" form (no spaces) used as a secondary fuzzy key: "otterly ai" -> "otterlyai". */
export function nameSlug(input?: string | null): string | null {
  const n = normalizeName(input);
  return n ? n.replace(/\s+/g, '') : null;
}
