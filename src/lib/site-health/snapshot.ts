/**
 * Site Health: a PageSnapshot from the two fetches, the seam between the expensive half (fetching,
 * parsing) and the cheap half (checks, each a pure function of the snapshot). Everything a check
 * could need is decided HERE: if a check has to reach back for the HTML, add a field to the snapshot
 * rather than handing the DOM downstream.
 */
import { contentHash, descriptionPixelWidth, exactUrlKey, extract, normaliseUrl, pixelWidth, siteHost, urlHash } from './extract';
import type { RawFetch, RenderedFetch } from './fetch';
import type { PageSignals, PageSnapshot } from './types';
import { fingerprint } from '@/lib/site-fix/fingerprint';

/** Bump when the LLM rubric changes, or every cached verdict is stale against the new questions. */
export const RUBRIC_VERSION = 'v2';

/** Fields a rich result requires, per type. Data rather than a column per requirement. */
const SCHEMA_REQUIRED: Record<string, string[]> = {
  Product: ['offers', 'price', 'availability'],
  Article: ['author', 'datePublished', 'dateModified'],
  BlogPosting: ['author', 'datePublished', 'dateModified'],
  NewsArticle: ['author', 'datePublished', 'dateModified'],
  // U-047 and T-010 read these. Before they were listed here, both looked for keys this function
  // never wrote: T-010 failed 831 pages that carry sameAs, U-047 every page with an Organization.
  Organization: ['name', 'url', 'logo', 'sameAs'],
};

/** Organization and the subtypes sites actually use, all held to the Organization requirements. */
export const ORGANIZATION_TYPES = new Set(['Organization', 'Corporation', 'LocalBusiness', 'OnlineBusiness', 'OnlineStore', 'NGO', 'EducationalOrganization', 'NewsMediaOrganization', 'ProfessionalService']);

/** An author that names a person or organization as an entity (typed, linked or referenced), not a bare string. */
function authorIsEntity(author: unknown): boolean {
  const list = Array.isArray(author) ? author : [author];
  return list.some((a) => !!a && typeof a === 'object' && (
    '@type' in (a as object) || '@id' in (a as object) || 'url' in (a as object) || 'sameAs' in (a as object)
  ));
}

/**
 * Which required fields each declared type actually carries. Walks the JSON-LD rather than trusting
 * `@type` alone, because "the page declares a Product" and "the page declares a Product a rich
 * result can use" are different claims and only the second one is actionable.
 */
function schemaFields(html: string): string[] {
  const found: string[] = [];
  const blocks = html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi);

  for (const [, body] of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.trim());
    } catch {
      continue; // counted as a parse error by extract(); not this function's job
    }
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      const types = ([] as string[]).concat((obj['@type'] as string | string[]) ?? []);
      for (const t of types) {
        // Article requirements are shared by its subtypes, so normalise to the base name the
        // requirement table is keyed on.
        const key = ORGANIZATION_TYPES.has(t) ? 'Organization' : SCHEMA_REQUIRED[t] ? t : t.endsWith('Article') ? 'Article' : null;
        if (!key) continue;
        const label = key === 'BlogPosting' || key === 'NewsArticle' ? 'Article' : key;
        for (const field of SCHEMA_REQUIRED[key]!) {
          if (hasField(obj, field)) found.push(`${label}.${field}`);
        }
        // U-046: whether the author is an entity a search engine can resolve, not only present.
        if (label === 'Article' && authorIsEntity(obj.author)) found.push('Article.authorLinked');
      }
      for (const v of Object.values(obj)) if (v && typeof v === 'object') walk(v);
    };
    walk(parsed);
  }
  return [...new Set(found)];
}

/**
 * `price` and `availability` live inside `offers`, so a flat key check would miss both. A price can
 * also be an AggregateOffer's lowPrice or sit in a priceSpecification; Google accepts all three.
 */
function hasField(obj: Record<string, unknown>, field: string): boolean {
  if (obj[field] != null && obj[field] !== '') return true;
  const offers = obj.offers;
  if (offers && typeof offers === 'object') {
    const list = (Array.isArray(offers) ? offers : [offers]).filter((o): o is Record<string, unknown> => !!o && typeof o === 'object');
    if (field === 'price') {
      return list.some((o) => o.price != null || o.lowPrice != null
        || (!!o.priceSpecification && typeof o.priceSpecification === 'object'
          && [o.priceSpecification].flat().some((p) => !!p && typeof p === 'object' && (p as Record<string, unknown>).price != null)));
    }
    return list.some((o) => o[field] != null);
  }
  return false;
}

export interface BuildSnapshotInput {
  siteId: string;
  raw: RawFetch;
  /** null when this URL was not sampled for rendering this crawl. */
  rendered: RenderedFetch | null;
  /** Status the same path returns on the other protocol, when probed. */
  httpTwinStatus?: number | null;
}

export interface BuiltSnapshot {
  snapshot: PageSnapshot;
  /**
   * The extracted main content, returned alongside rather than stored on the snapshot.
   *
   * The content pass needs it and nothing else does, and it is far too large to persist: ~12k
   * characters times 115M rows. So it lives only for as long as the crawl holds it in memory, which
   * is also why the content pass has to run in the same process as extraction rather than as a
   * later step reading snapshots back.
   */
  mainContent: string;
  /** The same content as light markdown, for page_content. Not on the snapshot for the same reason. */
  mainMarkdown: string;
}

export function buildSnapshot(input: BuildSnapshotInput): BuiltSnapshot {
  const { siteId, raw, rendered } = input;

  const normalised = normaliseUrl(raw.url);
  /*
   * Where the page was actually served from, slash and all: relative hrefs resolve against it, as in
   * a browser. Resolving against the slash-free identity sent `href="post"` on /blog/ to /post.
   */
  const servedFrom = raw.finalUrl || raw.url;
  const rawX = extract(raw.html, servedFrom);
  const renderedX = rendered && !rendered.error ? extract(rendered.html, servedFrom) : null;

  // Rendered is the authoritative view of the head where we have it, because that is what Googlebot
  // sees. Raw is authoritative for whether an AI crawler sees anything at all.
  const head = renderedX ?? rawX;
  const html = rendered && !rendered.error ? rendered.html : raw.html;

  const title = head.facts.title;
  const description = head.facts.metaDescription;

  // The scheme the page was served over, not the one the sitemap asked for: an http:// URL that
  // redirects to https:// is served over HTTPS.
  const isHttps = servedFrom.startsWith('https://');
  const subresources = rendered?.subresources ?? [];

  const signals: PageSignals = {
    subresources,
    // From the render's network log when there is one; otherwise from the markup itself, which is
    // where mixed content almost always lives (an http:// src on an image, script, stylesheet,
    // iframe or media tag). Without this the raw-only crawl never saw any and F-101 passed unmeasured.
    insecureSubresources: !isHttps ? [] : subresources.length
      ? subresources.filter((u) => u.startsWith('http://'))
      : insecureInMarkup(raw.html),
    httpInternalLinks: isHttps ? countHttpInternalLinks(html, servedFrom) : 0,
    httpTwinStatus: input.httpTwinStatus ?? null,
    renderError: rendered?.error ?? null,
    renderFailure: rendered?.failure ?? null,
    timedOut: raw.timedOut,
    redirectLoop: raw.redirectLoop,
    // An inline SVG's <title> is an accessible label, not a second document title.
    titleCount: (html.replace(/<svg[\s\S]*?<\/svg>/gi, '').match(/<title[\s>]/gi) ?? []).length,
    schemaFields: schemaFields(html),
    // What a crawler that runs no JavaScript gets (N-012), when the head above came from the render.
    rawSchemaFields: rendered && !rendered.error ? schemaFields(raw.html) : undefined,
    fingerprint: fingerprint(raw.headers, raw.html),
  };

  // X-Robots-Tag and the meta tag are two sources for one directive set, and a page can carry
  // contradictory values in each. Merged, because a crawler obeys the union.
  const headerRobots = (raw.headers['x-robots-tag'] ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const robotsDirectives = [...new Set([...head.metaRobots, ...headerRobots])];

  const canonical = head.facts.canonical;
  const path = safePath(normalised);

  const snapshot: PageSnapshot = {
    url: normalised,
    urlHash: urlHash(siteId, normalised),
    path1: path[0] ?? '',
    path2: path[1] ?? '',
    ...pageKeyOf(normalised),
    statusCode: raw.statusCode,
    fetchedUrl: exactUrlKey(raw.url),
    redirectTarget: raw.redirectTarget,
    redirectHops: raw.redirectHops,
    redirectStatuses: raw.redirectStatuses,
    contentType: raw.headers['content-type'] ?? '',
    responseTimeMs: raw.responseTimeMs,
    serverMs: raw.serverMs,
    headers: raw.headers,
    bytes: raw.bytes,
    signals,
    raw: rawX.facts,
    rendered: renderedX?.facts ?? null,
    titlePx: pixelWidth(title),
    metaDescriptionPx: descriptionPixelWidth(description),
    titleHash: title ? urlHash('title', title) : '',
    metaDescriptionHash: description ? urlHash('desc', description) : '',
    contentHash: contentHash(head.mainContent, RUBRIC_VERSION),
    h1Count: head.h1Count,
    headingLevels: head.headingLevels,
    lang: head.lang,
    hasViewport: head.hasViewport,
    hasCharset: head.hasCharset,
    hasFavicon: head.hasFavicon,
    robotsDirectives,
    indexable: isIndexable(raw.statusCode, robotsDirectives, canonical, normalised, raw.redirectHops > 0 ? raw.finalUrl : null),
    schemaParseErrors: rawX.parseErrors + (renderedX?.parseErrors ?? 0),
    hreflang: head.hreflang,

    metaDescriptionCount: head.metaDescriptionCount,
    metaRefresh: head.metaRefresh,
    nosnippetOnMain: head.nosnippetOnMain,
    renderBlocking: head.renderBlocking,
    images: head.images,
    // Rendered links where we have them: a client-rendered nav is still a link the crawl graph
    // has to know about, even though N-010 separately reports that it is invisible without JS.
    links: head.links,

    /*
     * Filled in by the link-graph pass in the crawl, once every URL has been fetched. They stay 0
     * here because a single page cannot know how many others point at it. If that pass stops writing
     * them, every check against `inDegree` passes on every page in silence.
     */
    headings: head.headings,
    publishedAt: head.publishedAt,
    declaredModifiedAt: head.declaredModifiedAt,
    social: head.social,
    // Injected spam can be in the server's HTML or added by script; either view counts.
    spam: renderedX ? {
      hiddenLinks: [...new Set([...rawX.spam.hiddenLinks, ...renderedX.spam.hiddenLinks])].slice(0, 10),
      spamLinks: [...new Set([...rawX.spam.spamLinks, ...renderedX.spam.spamLinks])].slice(0, 10),
      spamInHead: rawX.spam.spamInHead || renderedX.spam.spamInHead,
    } : rawX.spam,
    modifiedAt: head.modifiedAt ?? lastModified(raw.headers['last-modified']),
    healthScore: null,
    pageScores: null,
    pagespeed: null,
    issuesCritical: 0,
    issuesWarning: 0,
    issuesObservation: 0,
    depth: 0,
    inDegree: 0,
    discoveredVia: [],
    // Filled in by the content pass, which runs after fetching. null until then, and null is what
    // makes every modelled check not-applicable rather than passing.
    analysis: null,
    fetchedAt: new Date().toISOString(),
  };

  return { snapshot, mainContent: head.mainContent, mainMarkdown: head.mainMarkdown };
}

/**
 * The page key (docs/features/page-360.md), from a normalised URL. The SQL writers of page_daily and
 * ai_traffic_page_daily apply the same rule; keep them identical.
 */
function pageKeyOf(url: string): { host: string; pageKey: string } {
  try {
    const u = new URL(url);
    const p = u.pathname.toLowerCase().replace(/\/+/g, '/');
    return { host: u.hostname.toLowerCase().replace(/^www\./, ''), pageKey: p.length > 1 ? p.replace(/\/$/, '') : '/' };
  } catch {
    return { host: '', pageKey: '/' };
  }
}

function lastModified(header: string | undefined): string | null {
  const t = header ? Date.parse(header) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/**
 * The single boolean the funnel counts on, so it is worth being explicit about what it means:
 * a 200, not noindexed, and either self-canonical or carrying no canonical at all. A page pointing
 * its canonical elsewhere is deliberately excluded — it is asking not to be the indexed one.
 */
function isIndexable(status: number, directives: string[], canonical: string | null, url: string, landedOn: string | null): boolean {
  if (status !== 200) return false;
  // A URL that redirects to a different page is that page's alias, not an indexable page. One that
  // only gains or loses its trailing slash is still this page.
  if (landedOn && normaliseUrl(landedOn) !== url) return false;
  if (directives.includes('noindex') || directives.includes('none')) return false;
  if (canonical && normaliseUrl(canonical) !== url) return false;
  return true;
}

function safePath(url: string): string[] {
  try {
    return new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return [];
  }
}

/** http:// subresources declared in the markup: what an https:// page would load insecurely. */
function insecureInMarkup(html: string): string[] {
  const found = new Set<string>();
  const tag = /<(img|script|iframe|source|video|audio|embed|link)\b[^>]*>/gi;
  for (const [el, name] of html.matchAll(tag)) {
    if (name.toLowerCase() === 'link' && !/rel=["']?[^"'>]*\b(stylesheet|preload|icon)\b/i.test(el)) continue;
    const attr = el.match(/\s(?:src|href|srcset|poster)=["']?(http:\/\/[^"'\s>]+)/i);
    if (attr) found.add(attr[1]);
    if (found.size >= 50) break;
  }
  return [...found];
}

/** Internal anchors pointing at http:// from an https:// page (F-106). */
function countHttpInternalLinks(html: string, pageUrl: string): number {
  let host: string;
  try {
    host = siteHost(new URL(pageUrl).hostname);
  } catch {
    return 0;
  }
  let n = 0;
  for (const [, href] of html.matchAll(/<a[^>]+href=["']([^"']+)["']/gi)) {
    if (!href.startsWith('http://')) continue;
    try {
      if (siteHost(new URL(href).hostname) === host) n += 1;
    } catch {
      /* not a URL we can judge */
    }
  }
  return n;
}
