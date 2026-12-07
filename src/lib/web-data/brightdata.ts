/**
 * Bright Data implementation of the web-data contract, on the key AI Visibility already needs: pages
 * through a Web Unlocker zone (BRIGHTDATA_UNLOCKER_ZONE), search through a SERP API zone
 * (BRIGHTDATA_SERP_ZONE). Site maps and brand icons come from the site itself, as in the built-in
 * provider; Bright Data has no styleguide.
 */
import { BrightDataError, zoneFetch, zoneRequest } from '@/lib/brightdata/client';
import { errorMessage } from '@/lib/errors';
import { BuiltinWebData, readSitemaps, unsupported } from './builtin';
import { extractLinks } from './links';
import { meterCall } from './meter';
import { pageFromHtml } from './plain-page';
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

export class BrightDataWebData implements WebDataClient {
  readonly vendor = 'brightdata' as const;
  private site = new BuiltinWebData();

  constructor(private unlockerZone: string, private serpZone: string | null) {}

  private async metered<T>(accounting: WebAccounting, unitKind: 'unlocker' | 'serp', run: () => Promise<T>): Promise<T> {
    const started = Date.now();
    try {
      const out = await run();
      await meterCall('brightdata', accounting, { unitKind, units: 1, status: 'success', errorMessage: null, durationMs: Date.now() - started });
      return out;
    } catch (e) {
      await meterCall('brightdata', accounting, { unitKind, units: 1, status: 'error', errorMessage: errorMessage(e).slice(0, 500), durationMs: Date.now() - started });
      if (e instanceof BrightDataError) {
        throw new WebDataError(e.message, e.status === 403 || e.status === 429 ? 'WEBSITE_BLOCKED' : `HTTP_${e.status ?? 'TRANSPORT'}`);
      }
      throw e;
    }
  }

  async scrape(url: string, opts: ScrapeOptions, accounting: WebAccounting): Promise<ScrapeResult> {
    const want = new Set(opts.formats);
    const timeoutMs = opts.timeoutMs ?? 60_000;
    if (want.has('screenshot')) {
      const png = await this.metered(accounting, 'unlocker', async () =>
        (await zoneFetch(`Web Unlocker screenshot of ${url.slice(0, 100)}`, { zone: this.unlockerZone, url, format: 'raw', data_format: 'screenshot' }, timeoutMs)).arrayBuffer());
      return { url, screenshot: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, metadata: {} };
    }
    const html = await this.metered(accounting, 'unlocker', async () =>
      (await zoneFetch(`Web Unlocker read of ${url.slice(0, 100)}`, { zone: this.unlockerZone, url, format: 'raw' }, timeoutMs)).text());
    const page = pageFromHtml(html);
    if (!page.markdown) throw new WebDataError(`${url}: no content returned`, 'EMPTY');
    return {
      url,
      markdown: want.has('markdown') ? page.markdown : undefined,
      html: want.has('html') ? html : undefined,
      links: want.has('links') ? extractLinks(html, url) : undefined,
      images: want.has('images') ? [] : undefined,
      metadata: { title: page.title ?? undefined, description: page.description ?? undefined },
    };
  }

  async search(query: string, opts: SearchOptions, accounting: WebAccounting): Promise<SearchResult[]> {
    const zone = this.serpZone;
    if (!zone) throw unsupported('Web search on Bright Data (set BRIGHTDATA_SERP_ZONE)');
    const limit = Math.max(1, Math.min(100, opts.limit ?? 10));
    const params = new URLSearchParams({ q: query, num: String(Math.max(10, limit)), ...(opts.country ? { gl: opts.country.toLowerCase() } : {}) });
    const data = await this.metered(accounting, 'serp', () =>
      zoneRequest<{ organic?: { link?: string; title?: string; description?: string }[] }>(
        `SERP API search for "${query.slice(0, 50)}"`,
        { zone, url: `https://www.google.com/search?${params}`, format: 'raw', data_format: 'parsed_light' },
      ));
    return (data.organic ?? [])
      .filter((r): r is typeof r & { link: string } => typeof r.link === 'string')
      .slice(0, limit)
      .map((r) => ({ url: r.link, title: r.title ?? '', description: r.description ?? '' }));
  }

  async mapSite(site: string, opts: { limit?: number }): Promise<SiteUrl[]> {
    return readSitemaps(site, opts.limit ?? 1000);
  }

  async styleguide(): Promise<Styleguide | null> {
    return null;
  }

  async brand(site: string): Promise<BrandAssets | null> {
    return this.site.brand(site);
  }
}
