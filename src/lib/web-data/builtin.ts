/**
 * The web-data provider that needs no account: pages through a plain fetch, a site's URLs from its
 * sitemaps, its icon from the home page. It cannot render JavaScript, get past bot walls, take
 * screenshots or search, so those answer UNSUPPORTED and the setup page names the providers that can.
 */
import { extractLinks } from './links';
import { fetchPlainPage, metaContent, PlainPageError } from './plain-page';
import { safeFetch } from '@/lib/security/safe-fetch';
import { withScheme } from '@/lib/url';
import {
  WebDataError,
  type BrandAssets,
  type ScrapeOptions,
  type ScrapeResult,
  type SearchResult,
  type SiteUrl,
  type Styleguide,
  type WebDataClient,
} from './types';

const SITEMAP_TIMEOUT_MS = 8000;
/** Sitemap indexes can nest; two levels cover every common layout without crawling forever. */
const MAX_SITEMAPS = 20;

export const unsupported = (what: string) =>
  new WebDataError(`${what} needs a web data provider (Context.dev, Firecrawl or Bright Data; see docs/platform/web-data.md).`, 'UNSUPPORTED');

export class BuiltinWebData implements WebDataClient {
  readonly vendor = 'builtin' as const;

  async scrape(url: string, opts: ScrapeOptions): Promise<ScrapeResult> {
    if (opts.formats.includes('screenshot')) throw unsupported('Screenshots');
    let page;
    try {
      page = await fetchPlainPage(url, { timeoutMs: opts.timeoutMs ?? 15_000 });
    } catch (e) {
      if (e instanceof PlainPageError) {
        throw new WebDataError(`${url}: ${e.message}`, e.kind === 'blocked' ? 'WEBSITE_BLOCKED' : 'EMPTY', e.httpStatus);
      }
      throw e;
    }
    const want = new Set(opts.formats);
    return {
      url,
      markdown: want.has('markdown') ? page.markdown : undefined,
      html: want.has('html') ? page.html : undefined,
      links: want.has('links') ? extractLinks(page.html, url) : undefined,
      images: want.has('images') ? [] : undefined,
      metadata: { title: page.title ?? undefined, description: page.description ?? undefined },
    };
  }

  async search(): Promise<SearchResult[]> {
    throw unsupported('Web search');
  }

  async mapSite(site: string, opts: { limit?: number }): Promise<SiteUrl[]> {
    return readSitemaps(site, opts.limit ?? 1000);
  }

  async styleguide(): Promise<Styleguide | null> {
    return null;
  }

  async brand(site: string): Promise<BrandAssets | null> {
    const home = withScheme(site);
    const page = await fetchPlainPage(home).catch(() => null);
    if (!page) return null;
    const href =
      page.html.match(/<link[^>]+rel=["'][^"']*apple-touch-icon[^"']*["'][^>]+href=["']([^"']+)["']/i)?.[1] ??
      page.html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i)?.[1] ??
      metaContent(page.html, 'og:logo');
    if (!href) return null;
    try {
      return { logo: null, icon: new URL(href, home).toString() };
    } catch {
      return null;
    }
  }
}

/** A site's URLs from robots.txt's Sitemap lines, else /sitemap.xml, following sitemap indexes. */
export async function readSitemaps(site: string, limit: number): Promise<SiteUrl[]> {
  const home = withScheme(site);
  const text = async (url: string) => {
    const res = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; OrchlyBot/1.0)' } }, { timeoutMs: SITEMAP_TIMEOUT_MS }).catch(() => null);
    return res?.ok ? res.text() : null;
  };
  const robots = (await text(new URL('/robots.txt', home).toString())) ?? '';
  const queue = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  if (!queue.length) queue.push(new URL('/sitemap.xml', home).toString());

  const urls = new Set<string>();
  let read = 0;
  while (queue.length && read < MAX_SITEMAPS && urls.size < limit) {
    const xml = await text(queue.shift() as string);
    read++;
    if (!xml) continue;
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
    if (/<sitemapindex/i.test(xml)) queue.push(...locs);
    else for (const loc of locs) if (urls.size < limit) urls.add(loc);
  }
  return [...urls].map((url) => ({ url }));
}
