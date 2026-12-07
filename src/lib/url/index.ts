/**
 * URL and host primitives. People and APIs hand us sites in every shape: `acme.com`,
 * `https://www.acme.com/pricing`, `ACME.com/`. These read all of them the same way.
 *
 * Safe in the browser and on every server runtime: no imports.
 */

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** The input as a URL, with https:// assumed when it has no scheme; null when it is not a URL. */
export function parseUrl(input: string | null | undefined): URL | null {
  const raw = input?.trim();
  if (!raw) return null;
  try {
    return new URL(SCHEME.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
}

/** The input with https:// added when it has no scheme. */
export function withScheme(input: string): string {
  const raw = input.trim();
  return SCHEME.test(raw) ? raw : `https://${raw}`;
}

/**
 * The host of a URL or a bare domain: lowercase, without `www.`, a port or a trailing dot.
 * Null when there is none.
 *
 *   https://www.Acme.com:8443/pricing  ->  acme.com
 */
export function bareHost(input: string | null | undefined): string | null {
  const host = parseUrl(input)?.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  return host || null;
}

/** Whether two URLs or domains name the same host, ignoring `www.` and case. */
export function sameHost(a: string | null | undefined, b: string | null | undefined): boolean {
  const host = bareHost(a);
  return host !== null && host === bareHost(b);
}

/** Whether `host` is `site` or one of its subdomains. Both may be URLs or bare domains. */
export function isWithinHost(host: string | null | undefined, site: string | null | undefined): boolean {
  const h = bareHost(host);
  const s = bareHost(site);
  return h !== null && s !== null && (h === s || h.endsWith(`.${s}`));
}

const TRACKING_PARAMS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'fbclid', 'gclid', 'msclkid', 'twclid', 'li_fat_id',
  'mc_cid', 'mc_eid',
  '_ga', '_gl', '_hsenc', '_hsmi',
  'ref', 'source', 'campaign',
  // Reddit's thread context and sort order point at the same thread.
  'context', 'sort',
  'track', 'tracking', 'affiliate', 'aff_id',
];

/**
 * One spelling per page, so the same page cited with different tracking parameters, fragments or
 * host casing counts once: lowercase host without `www.`, no tracking parameters or fragment, no
 * trailing slash except on the root, the remaining parameters sorted. A string that is not a URL
 * comes back unchanged; AI answers cite plenty of those, and the caller decides what to do.
 *
 *   https://www.example.com/r/post/?utm_source=chatgpt.com#comment-1  ->  https://example.com/r/post
 */
export function canonicalUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  for (const param of TRACKING_PARAMS) parsed.searchParams.delete(param);
  parsed.hash = '';
  if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) parsed.pathname = parsed.pathname.slice(0, -1);
  const sorted = new URLSearchParams([...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)));
  parsed.search = sorted.size ? `?${sorted}` : '';
  return parsed.toString();
}

/** Whether two URLs are the same page once tracking parameters, fragments and casing are set aside. */
export function sameCanonicalUrl(a: string, b: string): boolean {
  return canonicalUrl(a) === canonicalUrl(b);
}
