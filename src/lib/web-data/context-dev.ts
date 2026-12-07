/**
 * Context.dev implementation of the web-data contract (https://docs.context.dev). Thin and
 * app-owned: plain fetch, no SDK. The API's quirks stay in this file (see ContextDevClient).
 */
import { extractLinks } from './links';
import { meterCall } from './meter';
import { fetchWithRetry } from '@/lib/http/retry';
import {
  WebDataError,
  type ScrapeOptions,
  type PageImage,
  type ScrapeResult,
  type SearchOptions,
  type SearchResult,
  type SiteUrl,
  type Styleguide,
  type BrandAssets,
  type WebAccounting,
  type WebDataClient,
} from './types';
import { bareHost } from '@/lib/url';
import { errorMessage } from '@/lib/errors';

const BASE = process.env.CONTEXT_DEV_API_URL || 'https://api.context.dev/v1';
const DEFAULT_TIMEOUT_MS = 60_000;
/** Attempts per call when rate limited (429) or the service hiccups (502/503/504). */
const MAX_ATTEMPTS = 3;
/** Longest we sit out a Retry-After before giving up on the call. */
const MAX_RETRY_WAIT_MS = 30_000;

interface Output<T = unknown> {
  requested?: boolean;
  success?: boolean | null;
  data?: T | null;
  error_code?: string;
  message?: string;
}

/** Every Context.dev answer may carry these; each endpoint adds its own fields. */
interface Envelope {
  message?: string;
  error_code?: string;
  key_metadata?: { credits_consumed?: number };
}

interface ScrapeResponse extends Envelope {
  url?: string;
  markdown?: Output<string>;
  html?: Output<string>;
  screenshot?: Output<string>;
  images?: PageImage[] | Output<PageImage[]>;
  metadata?: ScrapeResult['metadata'];
}
interface SearchResponse extends Envelope { results?: { url?: unknown; title?: unknown; description?: unknown }[] }
interface UrlsResponse extends Envelope { urls?: (string | { url?: unknown })[] }
interface StyleguideResponse extends Envelope { styleguide?: (Omit<Styleguide, 'colors'> & { colors?: Styleguide['colors'] }) | null }
type Logo = { url?: string; type?: string; mode?: string; resolution?: { width?: number } };
interface BrandResponse extends Envelope { brand?: { logos?: Logo[] } }

/**
 * Quirks the rest of the app should never have to know:
 *   - Scrape answers HTTP 200 even when the target failed. Each output carries its own `success` and
 *     `error_code` (WEBSITE_BLOCKED, NOT_FOUND), so a response with no successful requested output
 *     becomes a WebDataError here.
 *   - There is no links output; links are read from the HTML (links.ts).
 *   - Outputs come from a shared cache for 3 days unless `maxAgeMs` says otherwise.
 *   - Every response reports `key_metadata.credits_consumed`, so the meter records what was billed:
 *     a blocked page costs 0, a 404 costs 1, a search 1 per 10 results.
 *   - Rate limits are per key per minute and answer 429 with Retry-After, which is honoured here.
 */
export class ContextDevClient implements WebDataClient {
  readonly vendor = 'context-dev' as const;

  constructor(private apiKey: string, private base: string = BASE) {}

  /**
   * One API call, metered. Units are the credits the response says it consumed; a call that timed
   * out on our side very likely completed and billed on theirs, so it is recorded as one unit rather
   * than hidden.
   */
  private async request<T extends Envelope>(
    method: 'GET' | 'POST',
    path: string,
    payload: Record<string, unknown>,
    accounting: WebAccounting,
    unitKind: string,
    timeoutMs: number,
    fallbackUnits: (json: T) => number = () => 1,
  ): Promise<T> {
    const started = Date.now();
    let units = 0;
    let status = 'success';
    let failure: string | null = null;

    try {
      let url = `${this.base}${path}`;
      if (method === 'GET') {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(payload)) if (v !== undefined && v !== null) qs.set(k, String(v));
        url += `?${qs}`;
      }

      let res: Response;
      try {
        res = await fetchWithRetry(
          () =>
            fetch(url, {
              method,
              headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
              body: method === 'POST' ? JSON.stringify(payload) : undefined,
              // The API enforces its own deadline; ours only has to outlast it.
              signal: AbortSignal.timeout(timeoutMs + 15_000),
            }),
          { retryOn: (code) => code === 429 || code === 502 || code === 503 || code === 504, retries: MAX_ATTEMPTS - 1, maxDelayMs: MAX_RETRY_WAIT_MS },
        );
      } catch (e) {
        units = 1;
        throw new WebDataError(`context.dev ${path}: ${errorMessage(e).slice(0, 300)}`, 'TRANSPORT');
      }

      const json = (await res.json().catch(() => null)) as T | null;
      if (!res.ok) {
        throw new WebDataError(
          `context.dev ${path} ${res.status}: ${json?.message || res.statusText}`,
          json?.error_code ?? `HTTP_${res.status}`,
        );
      }
      units = Number(json?.key_metadata?.credits_consumed ?? (json ? fallbackUnits(json) : 1));
      return (json ?? {}) as T;
    } catch (e) {
      status = 'error';
      failure = errorMessage(e).slice(0, 500);
      throw e;
    } finally {
      await meterCall('context-dev', accounting, { unitKind, units, status, errorMessage: failure, durationMs: Date.now() - started });
    }
  }

  async scrape(url: string, opts: ScrapeOptions, accounting: WebAccounting): Promise<ScrapeResult> {
    const want = new Set(opts.formats);
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const body = {
      url,
      formats: {
        markdown: want.has('markdown'),
        html: want.has('html') || want.has('links'),
        screenshot: want.has('screenshot'),
        images: want.has('images'),
      },
      sharedParams: {
        mainContentOnly: opts.mainContentOnly ?? true,
        ...(opts.excludeSelectors?.length ? { excludeSelectors: opts.excludeSelectors } : {}),
      },
      ...(want.has('screenshot') && opts.fullPage ? { screenshotParams: { area: 'fullPage' } } : {}),
      // One copy of each picture, with its size and kind, so a caller can tell a product shot from an icon.
      ...(want.has('images') ? { imageParams: { dedupe: 'visual', enrich: ['dimensions', 'classification'] } } : {}),
      ...(opts.fresh ? { maxAgeMs: 0 } : opts.maxAgeMs !== undefined ? { maxAgeMs: opts.maxAgeMs } : {}),
      timeoutOpts: { milliseconds: timeoutMs, behavior: 'fail' },
    };

    const json = await this.request<ScrapeResponse>(
      'POST', '/web/scrape', body, accounting,
      // A screenshot is the unit the screenshot tool prices against, so it is not summed in with page scrapes.
      want.has('screenshot') ? 'screenshot' : 'scrape',
      timeoutMs,
    );

    const outputs: [string, Output<string>][] = (['markdown', 'html', 'screenshot'] as const)
      .filter((k) => body.formats[k])
      .map((k) => [k, (json?.[k] ?? {}) as Output<string>]);
    const ok = (k: string) => {
      const out = outputs.find(([n]) => n === k)?.[1];
      return out?.success ? (out.data ?? undefined) : undefined;
    };

    if (!outputs.some(([, o]) => o.success)) {
      const failed = outputs.find(([, o]) => o.error_code || o.message)?.[1];
      const message = failed?.message || 'no content returned';
      const httpStatus = Number(message.match(/HTTP (\d{3})/)?.[1]) || (failed?.error_code === 'NOT_FOUND' ? 404 : null);
      throw new WebDataError(`${url}: ${message}`, failed?.error_code ?? 'EMPTY', httpStatus);
    }

    const finalUrl: string = json?.url || url;
    const html = ok('html');
    return {
      url: finalUrl,
      markdown: want.has('markdown') ? ok('markdown') : undefined,
      html: want.has('html') ? html : undefined,
      links: want.has('links') ? (html ? extractLinks(html, finalUrl) : []) : undefined,
      screenshot: ok('screenshot'),
      // Returned as { success, data } like the other outputs; tolerate a bare array too.
      images: want.has('images') ? (Array.isArray(json.images) ? json.images : json.images?.data) ?? [] : undefined,
      metadata: json?.metadata ?? {},
    };
  }

  async search(query: string, opts: SearchOptions, accounting: WebAccounting): Promise<SearchResult[]> {
    const limit = Math.max(1, Math.min(100, opts.limit ?? 10));
    const json = await this.request<SearchResponse>(
      'POST', '/web/search',
      { query, numResults: Math.max(10, limit), ...(opts.country ? { country: opts.country.toLowerCase() } : {}) },
      accounting, 'search', DEFAULT_TIMEOUT_MS,
      (j) => Math.ceil((j.results?.length || 1) / 10),
    );
    return (json.results ?? [])
      .filter((r): r is typeof r & { url: string } => typeof r?.url === 'string')
      .slice(0, limit)
      .map((r) => ({ url: r.url, title: String(r.title ?? ''), description: String(r.description ?? '') }));
  }

  async mapSite(site: string, opts: { limit?: number }, accounting: WebAccounting): Promise<SiteUrl[]> {
    const json = await this.request<UrlsResponse>(
      'GET', '/web/urls', { domain: bareHost(site) ?? site, maxLinks: opts.limit ?? 1000 },
      accounting, 'map', DEFAULT_TIMEOUT_MS,
    );
    return (json.urls ?? [])
      .map((u) => (typeof u === 'string' ? { url: u } : u))
      .filter((u): u is SiteUrl => typeof u?.url === 'string');
  }

  async styleguide(site: string, accounting: WebAccounting): Promise<Styleguide | null> {
    const json = await this.request<StyleguideResponse>(
      'GET', '/web/styleguide', { domain: bareHost(site) ?? site },
      accounting, 'styleguide', DEFAULT_TIMEOUT_MS, () => 10,
    );
    const sg = json.styleguide;
    return sg && typeof sg === 'object' ? { ...sg, colors: sg.colors ?? {} } : null;
  }

  async brand(site: string, accounting: WebAccounting): Promise<BrandAssets | null> {
    const json = await this.request<BrandResponse>(
      'GET', '/brand/retrieve', { domain: bareHost(site) ?? site },
      accounting, 'brand', DEFAULT_TIMEOUT_MS,
    );
    const logos = (json.brand?.logos ?? []).filter((l) => typeof l.url === 'string');
    // Light mode first (pages are usually light); among icons, the largest.
    const pick = (type: string) => logos
      .filter((l) => l.type === type)
      .sort((a, b) => Number(b.mode !== 'dark') - Number(a.mode !== 'dark') || (b.resolution?.width ?? 0) - (a.resolution?.width ?? 0))[0]?.url ?? null;
    const logo = pick('logo');
    const icon = pick('icon');
    return logo || icon ? { logo, icon } : null;
  }
}
