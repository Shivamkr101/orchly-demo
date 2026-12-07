/**
 * The app's contract for reading the live web: scrape a page, search, list a site's URLs, read a
 * site's visual style. Call sites depend on these shapes, never on a vendor's, so changing the
 * provider is a change to one client file.
 */
import type { UsageFeature } from '@/lib/services/usage-features';
import type { Json } from '@/types/database';

/** The services that can answer for web data (index.ts picks one). */
export type WebDataVendor = 'context-dev' | 'firecrawl' | 'brightdata' | 'builtin';

/**
 * How one call is accounted for. Required on every method, so no paid call goes unrecorded.
 *
 *   { via: 'caller' }  the call site already writes its own usage_events row (`defineTool`'s `meter`
 *                      block for the agent tools, a direct `logProviderCall` in
 *                      backlinks/add-prospects). Logging here too would double count, and could
 *                      double charge.
 *   { via: 'usage' }   everything else. The client writes the row.
 */
export type WebAccounting =
  | { via: 'caller' }
  | {
      via: 'usage';
      /**
       * The workspace that TRIGGERED the call, which is not always the one that benefits: a
       * citation page is scraped once and read by every tenant that cited it. Attribution is for
       * finding the spend, not for apportioning it.
       */
      workspaceId: string;
      feature: UsageFeature;
      runId?: string | null;
      /** Anything worth seeing next to the row: the url, the caller, the batch. */
      meta?: { [key: string]: Json | undefined };
    };

type ScrapeFormat = 'markdown' | 'html' | 'links' | 'screenshot' | 'images';

export interface ScrapeOptions {
  formats: ScrapeFormat[];
  /**
   * Keep only the main content (default true). It can be too eager: on a review-site category page
   * it kept the FAQ and dropped the product list, so callers that need the whole page turn it off
   * and trim with `excludeSelectors` instead.
   */
  mainContentOnly?: boolean;
  /** CSS selectors removed before text outputs are built, e.g. ['nav', 'footer']. */
  excludeSelectors?: string[];
  /**
   * Accept a shared cached copy up to this old. The provider default (3 days) is right for reading;
   * anything that exists to notice a CHANGE (a link going live, a page being edited) passes `fresh`.
   */
  maxAgeMs?: number;
  fresh?: boolean;
  /** Screenshot the whole page rather than the first viewport. */
  fullPage?: boolean;
  timeoutMs?: number;
}

interface PageMetadata {
  title?: string;
  description?: string;
  language?: string;
  canonicalUrl?: string;
  author?: string;
  publishedTime?: string;
  siteName?: string;
  [k: string]: unknown;
}

export interface ScrapeResult {
  /** Final URL after redirects. */
  url: string;
  markdown?: string;
  html?: string;
  /** Absolute http(s) hrefs on the page, deduplicated, in document order. */
  links?: string[];
  /** A `data:image/...;base64,` URI. */
  screenshot?: string;
  /** The images the page shows, visually de-duplicated, with size and kind (the `images` format). */
  images?: PageImage[];
  metadata: PageMetadata;
}

export interface PageImage {
  url: string;
  alt: string | null;
  width?: number;
  height?: number;
  /** The provider's read of what it is: photo, graphic, screenshot, logo, wordmark, icon, pattern… */
  classification?: string;
}

export interface SearchOptions {
  /** Results wanted (the provider returns at least 10; extra are dropped). */
  limit?: number;
  /** Two-letter country to localise results to. */
  country?: string;
}

export interface SearchResult {
  url: string;
  title: string;
  description: string;
}

export interface SiteUrl {
  url: string;
  title?: string;
  description?: string;
}

/** A brand's marks, from the provider's brand lookup: the full logo and the square icon. */
export interface BrandAssets {
  /** The wordmark / full logo (light mode when there is a choice). */
  logo: string | null;
  /** The square mark, largest first: what a favicon or a small placement uses. */
  icon: string | null;
}

export interface Styleguide {
  colors: { accent?: string; background?: string; text?: string; [k: string]: string | undefined };
  typography?: unknown;
  components?: unknown;
  mode?: string;
}

/**
 * A request the provider answered but could not fulfil. `code` is the provider's error code
 * (WEBSITE_BLOCKED, NOT_FOUND, ...), or UNSUPPORTED when the configured provider cannot do what was
 * asked; `httpStatus` is the TARGET page's status when one was reported, so a 404 page can be told
 * apart from a bot wall.
 */
export class WebDataError extends Error {
  constructor(message: string, readonly code: string | null, readonly httpStatus: number | null = null) {
    super(message);
    this.name = 'WebDataError';
  }

  get blocked(): boolean {
    return this.code === 'WEBSITE_BLOCKED';
  }
}

export interface WebDataClient {
  readonly vendor: WebDataVendor;
  scrape(url: string, opts: ScrapeOptions, accounting: WebAccounting): Promise<ScrapeResult>;
  /** Throws WebDataError UNSUPPORTED when the provider has no search. */
  search(query: string, opts: SearchOptions, accounting: WebAccounting): Promise<SearchResult[]>;
  /** A site's URLs, from its sitemaps and discovery. `site` may be a URL or a bare domain. */
  mapSite(site: string, opts: { limit?: number }, accounting: WebAccounting): Promise<SiteUrl[]>;
  styleguide(site: string, accounting: WebAccounting): Promise<Styleguide | null>;
  /** The brand's logo and icon, by domain. */
  brand(site: string, accounting: WebAccounting): Promise<BrandAssets | null>;
}
