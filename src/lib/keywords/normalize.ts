/**
 * Canonical keyword and domain forms: the keys of the shared `keyword_facts` and `domain_authority`
 * tables. They mirror `kw_norm()` and `domain_norm()` in SQL, which the database needs for keys and
 * cannot call TypeScript for. A disagreement errors nowhere; the cache just stops hitting and every
 * lookup is paid twice. __tests__/normalize.test.ts pins both sides.
 */

/**
 * The same search, spelled once. Lowercase, trimmed, internal whitespace collapsed.
 *
 * Deliberately conservative. It is tempting to also strip punctuation or stem plurals, but "seo" and
 * "seo's" are one query while "email warmup" and "email warmups" are frequently priced differently
 * by the vendor, and collapsing them would silently average two facts into one. Normalisation
 * decides identity; anything cleverer than whitespace belongs in clustering, where it can be
 * measured and reversed.
 */
export function kwNorm(keyword: string | null | undefined): string {
  const s = (keyword ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return s;
}

/**
 * The host, from either a bare domain or a full URL.
 *
 * Callers genuinely have both shapes: `domain_authority` is keyed on a host, while the SERP writer
 * only ever sees result URLs. Scheme, `www.`, port, path, query and fragment all go.
 *
 * Getting this wrong is silent and expensive in one specific way: leave the path on, and every URL
 * becomes its own "domain", so the authority cache never hits and every SERP costs a fresh lookup
 * per result. That is exactly what the first version of the SQL function did.
 */
export function domainNorm(urlOrDomain: string | null | undefined): string {
  const raw = (urlOrDomain ?? '').trim().toLowerCase();
  if (!raw) return '';
  return raw
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '') // scheme
    .replace(/^www\./, '')
    .split('/')[0]                          // path / query / fragment
    .replace(/:[0-9]+$/, '');               // port
}

/**
 * The join key for a page: host + path, no scheme, no www, no query, no trailing slash.
 *
 * This is the identity that six tables never agreed on. `page_content` normalises the host but
 * leaves the path's case alone; `sitemap_urls` stores the raw URL; `tracked_pages` has its own hash.
 * The result was that no code could reliably join a page to itself, which is how content_gap ended
 * up reading the emptiest of the six and emitting 342 "write new" against 3 "refresh".
 *
 * LOWERCASING THE PATH IS A DELIBERATE CHOICE. Paths are formally case-sensitive, so this can in
 * principle merge /Guide and /guide. In practice every CMS in our customer base serves lowercase
 * paths, and the alternative — /Guide and /guide as two pages with two coverage states — is a far
 * more common and more confusing failure than the one it avoids. Mirrored by page_url_norm() in SQL.
 */
export function pageUrlNorm(url: string | null | undefined): string {
  const raw = (url ?? '').trim().toLowerCase();
  if (!raw) return '';
  const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '');
  const withoutQuery = withoutScheme.split(/[?#]/)[0];
  const trimmed = withoutQuery.replace(/\/+$/, '');
  return trimmed;
}

/**
 * Does this Search Console property describe the brand's own site?
 *
 * Accepts the three shapes GSC uses — `sc-domain:acme.com`, `https://acme.com/`,
 * `https://blog.acme.com/` — and treats a subdomain on either side as a match, because a workspace
 * whose brand is recorded as `blog.acme.com` legitimately owns the `acme.com` domain property and
 * vice versa. An unrelated host is not a match, which is the case this exists to catch.
 *
 * Lives here rather than with either consumer because both the topic map and the GSC detectors need
 * it, and putting it in either one made the other import across a layer boundary.
 */
export function gscSiteMatchesBrand(siteUrl: string, brandDomain: string): boolean {
  const brand = domainNorm(brandDomain);
  const host = domainNorm((siteUrl || '').replace(/^sc-domain:/, ''));
  if (!brand || !host) return false;
  return host === brand || host.endsWith(`.${brand}`) || brand.endsWith(`.${host}`);
}

/** Market key used wherever a fact is only true in one country and language. */
export function marketKey(country: string, language: string): string {
  return `${(country || '').toUpperCase()}|${(language || '').toLowerCase()}`;
}

/**
 * Word count of the normalised form. One word is a head term, and the shape gate leans on this.
 * Empty string counts as zero rather than one, which is what `split` would otherwise give.
 */
export function wordCount(keyword: string): number {
  const n = kwNorm(keyword);
  return n ? n.split(' ').length : 0;
}

/** Mirrors the `is_question` generated column on keyword_facts. */
const QUESTION_RE = /^(what|why|how|when|where|which|who|is|are|can|do|does|should)\s/;

export function isQuestion(keyword: string): boolean {
  return QUESTION_RE.test(kwNorm(keyword));
}
