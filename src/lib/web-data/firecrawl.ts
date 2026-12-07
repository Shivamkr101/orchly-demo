/**
 * Firecrawl implementation of the web-data contract (https://docs.firecrawl.dev, API v2). Works with
 * Firecrawl's cloud or a self-hosted Firecrawl (FIRECRAWL_API_URL; the key is then optional).
 */
import { meterCall } from './meter';
import { fetchWithRetry } from '@/lib/http/retry';
import { errorMessage } from '@/lib/errors';
import {
  WebDataError,
  type BrandAssets,
  type ScrapeOptions,
  type ScrapeResult,
  type SearchOptions,
  type SearchResult,
  type SiteUrl,
  type Styleguide,
  type WebAccounting,
  type WebDataClient,
} from './types';

const DEFAULT_TIMEOUT_MS = 60_000;

type Link = string | { url?: unknown; title?: unknown; description?: unknown };

interface Branding {
  colors?: Record<string, string | undefined>;
  typography?: { fontFamilies?: { primary?: string; heading?: string } };
  images?: { logo?: string | null; favicon?: string | null };
  logo?: string | null;
}

interface Page {
  markdown?: string;
  html?: string;
  links?: string[];
  screenshot?: string;
  images?: string[];
  branding?: Branding;
  metadata?: Record<string, unknown> & { statusCode?: number; creditsUsed?: number };
  /** Search results (v2); v1 answered with a bare array. */
  web?: Link[];
}

interface Answer {
  success?: boolean;
  error?: string;
  creditsUsed?: number;
  data?: Page | Link[];
  /** Map results. */
  links?: Link[];
}

const page = (json: Answer): Page => (json.data && !Array.isArray(json.data) ? json.data : {});

export class FirecrawlWebData implements WebDataClient {
  readonly vendor = 'firecrawl' as const;

  constructor(private apiKey: string | null, private base: string) {}

  private async request(path: string, body: Record<string, unknown>, accounting: WebAccounting, unitKind: string, timeoutMs: number): Promise<Answer> {
    const started = Date.now();
    let units = 1;
    let status = 'success';
    let failure: string | null = null;
    try {
      let res: Response;
      try {
        res = await fetchWithRetry(
          () => fetch(`${this.base}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs + 15_000),
          }),
          { retryOn: (code) => code === 429 || code === 502 || code === 503 || code === 504, retries: 2, maxDelayMs: 30_000 },
        );
      } catch (e) {
        throw new WebDataError(`firecrawl ${path}: ${errorMessage(e).slice(0, 300)}`, 'TRANSPORT');
      }
      const json = (await res.json().catch(() => null)) as Answer | null;
      if (!res.ok || !json || json.success === false) {
        throw new WebDataError(`firecrawl ${path} ${res.status}: ${json?.error || res.statusText}`, res.status === 403 ? 'WEBSITE_BLOCKED' : `HTTP_${res.status}`);
      }
      units = Number(json.creditsUsed ?? page(json).metadata?.creditsUsed ?? 1) || 1;
      return json;
    } catch (e) {
      status = 'error';
      failure = errorMessage(e).slice(0, 500);
      throw e;
    } finally {
      await meterCall('firecrawl', accounting, { unitKind, units, status, errorMessage: failure, durationMs: Date.now() - started });
    }
  }

  async scrape(url: string, opts: ScrapeOptions, accounting: WebAccounting): Promise<ScrapeResult> {
    const want = new Set(opts.formats);
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const formats: unknown[] = [...want].map((f) => (f === 'screenshot' ? { type: 'screenshot', fullPage: Boolean(opts.fullPage) } : f));
    const json = await this.request('/v2/scrape', {
      url,
      formats,
      onlyMainContent: opts.mainContentOnly ?? true,
      ...(opts.excludeSelectors?.length ? { excludeTags: opts.excludeSelectors } : {}),
      ...(opts.fresh ? { maxAge: 0 } : opts.maxAgeMs !== undefined ? { maxAge: opts.maxAgeMs } : {}),
      timeout: timeoutMs,
    }, accounting, want.has('screenshot') ? 'screenshot' : 'scrape', timeoutMs);

    const data = page(json);
    const meta = data.metadata ?? {};
    const httpStatus = typeof meta.statusCode === 'number' ? meta.statusCode : null;
    if (httpStatus && httpStatus >= 400) throw new WebDataError(`${url}: HTTP ${httpStatus}`, httpStatus === 404 ? 'NOT_FOUND' : 'EMPTY', httpStatus);
    return {
      url: typeof meta.url === 'string' ? meta.url : typeof meta.sourceURL === 'string' ? meta.sourceURL : url,
      markdown: data.markdown,
      html: data.html,
      links: want.has('links') ? (data.links ?? []).filter((l) => /^https?:/i.test(l)) : undefined,
      // Firecrawl answers with a hosted image; callers expect the picture itself.
      screenshot: data.screenshot ? await asDataUri(data.screenshot) : undefined,
      images: want.has('images') ? (data.images ?? []).map((src) => ({ url: src, alt: null })) : undefined,
      metadata: { ...meta, title: str(meta.title), description: str(meta.description) },
    };
  }

  async search(query: string, opts: SearchOptions, accounting: WebAccounting): Promise<SearchResult[]> {
    const limit = Math.max(1, Math.min(100, opts.limit ?? 10));
    const json = await this.request('/v2/search', { query, limit, ...(opts.country ? { country: opts.country.toUpperCase() } : {}) }, accounting, 'search', DEFAULT_TIMEOUT_MS);
    const rows: Link[] = Array.isArray(json.data) ? json.data : page(json).web ?? [];
    return toSiteUrls(rows).slice(0, limit).map((r) => ({ url: r.url, title: r.title ?? '', description: r.description ?? '' }));
  }

  async mapSite(site: string, opts: { limit?: number }, accounting: WebAccounting): Promise<SiteUrl[]> {
    const json = await this.request('/v2/map', { url: site, limit: opts.limit ?? 1000 }, accounting, 'map', DEFAULT_TIMEOUT_MS);
    return toSiteUrls(json.links ?? []);
  }

  private async branding(site: string, accounting: WebAccounting): Promise<Branding | null> {
    const json = await this.request('/v2/scrape', { url: site, formats: ['branding'] }, accounting, 'styleguide', DEFAULT_TIMEOUT_MS);
    return page(json).branding ?? null;
  }

  async styleguide(site: string, accounting: WebAccounting): Promise<Styleguide | null> {
    const b = await this.branding(site, accounting);
    if (!b) return null;
    const c = b.colors ?? {};
    const fonts = b.typography?.fontFamilies ?? {};
    return {
      colors: { accent: c.primary ?? c.accent, secondary: c.secondary, background: c.background, text: c.textPrimary },
      // The shape the Brand Brain reads fonts from (headings.h1, p).
      typography: { headings: { h1: { fontFamily: fonts.heading ?? fonts.primary } }, p: { fontFamily: fonts.primary } },
    };
  }

  async brand(site: string, accounting: WebAccounting): Promise<BrandAssets | null> {
    const b = await this.branding(site, accounting);
    const logo = b?.images?.logo ?? b?.logo ?? null;
    const icon = b?.images?.favicon ?? null;
    return logo || icon ? { logo, icon } : null;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

function toSiteUrls(rows: Link[]): (SiteUrl & { title?: string; description?: string })[] {
  return rows
    .map((r) => (typeof r === 'string' ? { url: r } : { url: str(r.url), title: str(r.title), description: str(r.description) }))
    .filter((r): r is SiteUrl => typeof r.url === 'string');
}

async function asDataUri(src: string): Promise<string | undefined> {
  if (src.startsWith('data:')) return src;
  const res = await fetch(src, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!res?.ok) return undefined;
  const type = res.headers.get('content-type') || 'image/png';
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
}
