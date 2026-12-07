/** What a check reads: one page's fetch facts and parsed signals, and the site-wide context. */
import type { SiteEvidence } from './evidence/types';
import type { PageSpeed } from './pagespeed';
import type { ContentAnalysis } from './content-pass';
import type { ImageFact, LinkFact, SocialTags, SpamSignals } from './extract';

import type { Fingerprint } from '@/lib/site-fix/fingerprint';
import type { PageScores, PageStatus } from './types';
/**
 * One side of the dual fetch. We keep both because the divergence between them IS the product:
 * eleven of the fourteen AI crawlers we care about never run the rendered column.
 */
export interface FetchFacts {
  /** Total words in the document body. */
  wordCount: number;
  /** Words in the main content only, with nav/header/footer/aside stripped. */
  mainWordCount: number;
  /** Consent-wall wording at the top of the main text (N-023). Absent on older snapshots. */
  consentWording?: boolean;
  /** Anchors with an href. The discovery path. */
  linkCount: number;
  title: string | null;
  metaDescription: string | null;
  canonical: string | null;
  h1: string | null;
  headingCount: number;
  /** JSON-LD `@type` values found, deduped. Empty array means no structured data. */
  schemaTypes: string[];
}

/**
 * Extractor-derived facts a check needs that are neither a header nor a word count. Empty arrays
 * and nulls are the honest defaults: an unprobed HTTP twin is `null`, not `0`.
 */
export interface PageSignals {
  /** Render-critical subresources the page references, for the robots.txt block check. */
  subresources: string[];
  /** Subresources loaded over HTTP from an HTTPS page. */
  insecureSubresources: string[];
  /** Internal links pointing at http:// from an https:// page. */
  httpInternalLinks: number;
  /** Status the same path returns on the other protocol. null when it was not probed. */
  httpTwinStatus: number | null;
  /** Why rendering failed, when it did. Distinct from "not sampled for rendering". */
  renderError: string | null;
  /**
   * Whose fault the render failure was.
   *
   * `page` means their document did not come up. `infrastructure` means OUR browser died — a closed
   * target, a dropped devtools connection, a worker OOM. Reporting that as "Page fails to render"
   * would put a critical defect on every URL in the crawl the moment a worker wobbles, which is a
   * fabricated finding at fleet scale. Infrastructure failures are not-applicable, never a finding.
   */
  renderFailure: 'page' | 'infrastructure' | null;
  timedOut: boolean;
  redirectLoop: boolean;
  /** More than one <title> in the document. */
  titleCount: number;
  /**
   * Required fields actually present on each declared schema type, as `Type.field`, e.g.
   * ['Product.offers', 'Product.price']. A list rather than a boolean per field so a new
   * rich-result requirement is data, not another column.
   */
  schemaFields: string[];
  /** The same from the raw HTML, only when the page was rendered (otherwise schemaFields is raw). */
  rawSchemaFields?: string[];
  /**
   * Which CMS, framework, host and CDN answered this page (site-fix/fingerprint.ts). The crawl turns
   * these into the site's layers. Optional: snapshots cached before it existed do not carry it.
   */
  fingerprint?: Fingerprint;
}

/**
 * Everything the crawl worker extracted for one URL in one crawl. This is the unit checks read and
 * the unit that lands in the Tinybird audit_url_snapshots datasource.
 *
 * Note what is stored: derived and compact values, not the page. `titlePx` rather than a font
 * calculation at check time, `titleHash` rather than comparing strings across 96,000 rows. The few
 * raw strings kept (title, description, h1) are short and the UI has to display them anyway.
 */
export interface PageSnapshot {
  url: string;
  /**
   * A tag, category, author, date or numbered listing page.
   * Fetched for its links, which the link graph needs, and otherwise left out of the crawl: no page
   * checks, no page row, no issue. Unset on every page someone asked to audit.
   */
  archive?: boolean;
  /** hash(site_id, normalised_url). Stable identity across crawls — there is no surrogate key. */
  urlHash: string;
  /** First path segment, pre-split so the breakdown engine never parses a URL at read time. */
  path1: string;
  path2: string;
  /**
   * The page key every source agrees on (docs/features/page-360.md): host without www, path lowercased,
   * no trailing slash, no query. How Pages, page_content and agents find this page's audit.
   */
  host: string;
  pageKey: string;

  // Transport
  statusCode: number;
  /**
   * The address this crawl fetched, exactly (slash kept): `url` is the page's identity, this is
   * where it was requested. Optional because older snapshots do not have it.
   */
  fetchedUrl?: string;
  redirectTarget: string | null;
  redirectHops: number;
  /** Status of each redirect hop, in order; empty when none. Absent on older snapshots. */
  redirectStatuses?: number[];
  contentType: string;
  responseTimeMs: number;
  /** The answering server's time to headers; see RawFetch.serverMs. Absent on older snapshots. */
  serverMs?: number;
  /**
   * Real HTTP response headers, lower-cased. Only the ones a check reads are retained.
   * Extractor output does NOT go here — see `signals`.
   */
  headers: Record<string, string>;
  /** Bytes of the response body. */
  bytes: number;
  /**
   * Facts the extractor derived that are not headers and not word counts. Typed rather than a
   * loose string map, because these were briefly smuggled through `headers` as `x-orchly-*`
   * pseudo-headers and a check reading `headers['x-orchly-schema-offers']` reads like it is
   * inspecting an HTTP header, which it is not. Typos in a loose map fail silently as a pass.
   */
  signals: PageSignals;

  // The dual fetch. `rendered` is null when the page was not rendered this crawl.
  raw: FetchFacts;
  rendered: FetchFacts | null;

  // Parsed from the rendered document where present, else raw
  /** Rendered pixel width of the title, not its character count. Google truncates on pixels. */
  titlePx: number;
  metaDescriptionPx: number;
  /** For cross-site uniqueness without comparing strings across 96,000 rows. */
  titleHash: string;
  metaDescriptionHash: string;
  /** Of the extracted MAIN content. Gates the LLM pass; must never be of the raw HTML. */
  contentHash: string;

  h1Count: number;
  /** Heading levels in document order, e.g. [1,2,2,3,2]. */
  headingLevels: number[];
  lang: string | null;
  hasViewport: boolean;
  hasCharset: boolean;
  hasFavicon: boolean;

  /** meta robots and X-Robots-Tag, normalised, lower-cased, deduped, both sources merged. */
  robotsDirectives: string[];
  /** Resolved from status + robots + canonical. The single boolean the funnel counts on. */
  indexable: boolean;

  /** JSON-LD blocks that failed to parse at all. Length > 0 is a hard schema failure. */
  schemaParseErrors: number;

  hreflang: { lang: string; href: string }[];

  /** More than one meta description: engines pick one and it is not your choice. */
  metaDescriptionCount: number;
  /** The `content` of a meta refresh, when the page carries one. */
  metaRefresh: string | null;
  /** `data-nosnippet` wrapping the bulk of the main content, not a byline. */
  nosnippetOnMain: boolean;
  /** Head scripts and stylesheets that block the first paint. */
  renderBlocking: number;
  /** Every `<img>` on the page, with the attributes layout shift and weight depend on. */
  images: ImageFact[];
  /**
   * Every anchor. TRANSIENT: the crawl builds the link graph from these and then drops them, so
   * they are never written to the snapshot row. A page with 200 links across 96,000 URLs would be
   * nineteen million strings in a column nothing queries.
   */
  links: LinkFact[];

  // What the page says about itself, for the Content view and freshness
  /** Every heading in order with its text, capped at 80. */
  headings: { level: number; text: string }[];
  /** From meta tags or JSON-LD. */
  publishedAt: string | null;
  /** From meta tags or JSON-LD, else the Last-Modified header. */
  modifiedAt: string | null;
  /** The modified date the page declares itself (meta or JSON-LD), never a header. Absent on older snapshots. */
  declaredModifiedAt?: string | null;
  /** og: and twitter: tags (U-060). Absent on older snapshots. */
  social?: SocialTags;
  /** Signs of injected content (T-033). Absent on older snapshots. */
  spam?: SpamSignals;

  // Set by the check step: this page's own score and failures by severity
  healthScore: number | null;
  /** The same score split the way the site's is: for search, for AI answers, and per pillar. */
  pageScores: PageScores | null;
  /** PageSpeed Insights (mobile), for the pages the crawl tested (pagespeed.ts); null for the rest. */
  pagespeed: PageSpeed | null;
  issuesCritical: number;
  issuesWarning: number;
  issuesObservation: number;

  // Crawl-graph derived. Zero until A2 has run.
  depth: number;
  inDegree: number;
  discoveredVia: string[];

  /**
   * The LLM content pass for this URL, when one ran. `null` means it did not — not sampled, gated
   * as unchanged and then not carried forward, or the call failed. Every modelled check reads this
   * and returns not-applicable when it is null, because "we did not look" must never read as
   * "we looked and it was fine".
   */
  analysis: ContentAnalysis | null;

  fetchedAt: string;
}

/**
 * Facts that are true of the whole site, built once per crawl and handed to every check. This is
 * where a check gets what it cannot see from one page: is this title unique, is robots.txt valid,
 * is this URL in the sitemap.
 */
export interface SiteContext {
  siteId: string;
  rootUrl: string;
  crawlId: number;

  robots: {
    fetched: boolean;
    statusCode: number | null;
    /** Lines that failed to parse. A syntax error in robots.txt is silently catastrophic. */
    parseErrors: string[];
    sitemapUrls: string[];
    /** Per-agent crawl-delay in seconds, where declared. */
    crawlDelay: Record<string, number>;
    /** Agents whose access is disallowed at the root. */
    disallowedAgents: string[];
    /** Resolves a URL against the parsed rules for one agent. */
    isAllowed: (url: string, agent: string) => boolean;
  };

  sitemap: {
    fetched: boolean;
    parseErrors: string[];
    /** URL count across the whole sitemap index. */
    urlCount: number;
    byteSize: number;
    /**
     * Every normalised URL the sitemap declares. Exposed rather than hidden behind `has` because
     * the crawler needs the list to know what to fetch, and re-fetching the sitemap to get back
     * what we already parsed is the kind of waste that looks harmless at one site.
     */
    urls: ReadonlySet<string>;
    /**
     * The URL to fetch for a page: exactly as the sitemap writes it (trailing slash and all), or the
     * URL itself when the sitemap does not list it. `urls` holds identities; this holds addresses.
     */
    exactOf: (url: string) => string;
    /** Membership test over the set above. Sets of 96,000 URLs, so never an array scan. */
    has: (url: string) => boolean;
    /** The sitemap's <lastmod> for a URL (ISO), or null when it gives none. */
    lastmodOf: (url: string) => string | null;
  };

  /** titleHash → how many URLs on this crawl share it. Duplicate detection without a self-join. */
  titleHashCounts: Map<string, number>;
  metaDescriptionHashCounts: Map<string, number>;
  /**
   * content_hash → how many indexable URLs render it. The basis for duplicate detection, which is
   * an equality test on extracted MAIN content, never on the raw body.
   */
  contentHashCounts: Map<string, number>;
  /**
   * Normalised URL → what the crawl found there. Lets a check ask about a page OTHER than the one
   * it is running on: whether a canonical target errors, whether an internal link is broken.
   * Absent means the URL was not in this crawl, which is not the same as broken.
   */
  pageStatus: Map<string, PageStatus>;

  /**
   * path1 → how many indexable pages in that section the content pass called templated. Absent
   * when the context was built without the crawl's snapshots (one page, a live re-check), where
   * the volume T-032 asks about cannot be known.
   */
  templatedBySection?: Map<string, number>;

  /**
   * What the site's pages cannot say, from Search Console, Bing, AI crawler logs, the backlink
   * index and the TLS handshake (evidence/). Absent in contexts built without it (tests, a page
   * audited on its own before evidence loads): every check that needs it is then N/A.
   */
  evidence?: SiteEvidence;
  /** Image URLs the crawl's pages use, probed once each: status, for F-042. Absent when not probed. */
  imageStatus?: Map<string, PageStatus>;

  /** The same URL's snapshot from the previous crawl, when there is one. Powers change detection. */
  previous?: PageSnapshot | null;

  /**
   * The archive pages this crawl fetched (PageSnapshot.archive) and whether each is open to
   * indexing, for R-075. Absent in a context built without the crawl's snapshots.
   */
  archives?: { url: string; indexable: boolean }[];
}
