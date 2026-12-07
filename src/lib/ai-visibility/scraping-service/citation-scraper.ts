/**
 * Turns a cited URL into article markdown, outbound links and metadata. A plain fetch first (free);
 * the web data provider only when that is blocked, empty or JS-rendered. The paid scrape keeps the whole page
 * minus nav and footer: a main-content filter drops the product list on review-site category pages.
 */

import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { getWebData, WebDataError, type WebAccounting, type WebDataClient } from '@/lib/web-data';
import { countWords, fetchPlainPage, metaContent, PlainPageError } from '@/lib/web-data/plain-page';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

interface ScrapedLink {
  target_url: string;
  target_domain: string; // registrable domain (for brand resolution)
  anchor_text: string | null;
}

export interface ScrapedPage {
  status: 'success' | 'empty' | 'blocked' | 'failed';
  method: 'simple_fetch' | 'context_dev';
  markdown: string;
  title: string | null;
  author: string | null;
  publishedAt: string | null; // ISO or null
  links: ScrapedLink[];
  wordCount: number;
  error?: string;
}

/** Below this the free fetch is too thin to use, and Context.dev is tried. */
const MIN_WORDS = 80;

/**
 * Hosts that never yield usable article markdown: JS-only shells, hard paywalls and bot walls. The
 * free fetch always comes back thin, and the paid scraper comes back empty, so they are skipped
 * before a credit is spent.
 */
const UNSCRAPABLE = /(^|\.)(youtube\.com|youtu\.be|medium\.com|x\.com|twitter\.com|facebook\.com|instagram\.com|tiktok\.com)$/;

/** False when a URL is known-unscrapable and must not be sent to the paid scraper. */
export function isScrapableCitation(url: string): boolean {
  let host: string;
  try {
    const u = new URL(url);
    if (/\.pdf$/i.test(u.pathname)) return false;
    host = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
  return !UNSCRAPABLE.test(host);
}

export async function scrapeCitationPage(
  url: string,
  accounting: WebAccounting,
): Promise<ScrapedPage> {
  const free = await plainFetch(url).catch((e): ScrapedPage => ({
    status: 'failed', method: 'simple_fetch', markdown: '', title: null, author: null, publishedAt: null,
    links: [], wordCount: 0, error: String(e?.message || e),
  }));
  if (free.status === 'success' && free.wordCount >= MIN_WORDS) return free;

  const web = getWebData();
  // The built-in provider is the same plain fetch, so a second try would only repeat it.
  if (web.vendor !== 'builtin') {
    try {
      const r = await paidScrape(web, url, accounting);
      if (r.status === 'success') return r;
    } catch (e) {
      // A bot wall is worth recording as such: the scanner retries those on the short TTL.
      if (free.status !== 'success' && e instanceof WebDataError && e.blocked) return blank('context_dev', 'blocked', e.message);
      log.warn('citation paid scrape failed; keeping the free result', { error: errorMessage(e) });
    }
  }

  // A thin but usable free result, else the free fetch's failure.
  return free;
}

async function plainFetch(url: string): Promise<ScrapedPage> {
  let page;
  try {
    page = await fetchPlainPage(url);
  } catch (e) {
    if (e instanceof PlainPageError) return blank('simple_fetch', e.kind, e.message);
    throw e;
  }
  const { markdown, html } = page;
  const wordCount = countWords(markdown);
  if (wordCount < 20) return blank('simple_fetch', 'empty', 'thin content');

  return {
    status: 'success',
    method: 'simple_fetch',
    markdown,
    title: page.title,
    author: metaContent(html, 'author') || metaContent(html, 'article:author'),
    publishedAt: validDate(metaContent(html, 'article:published_time') || metaContent(html, 'og:article:published_time') || timeDatetime(html)),
    links: parseMarkdownLinks(markdown),
    wordCount,
  };
}

async function paidScrape(web: WebDataClient, url: string, accounting: WebAccounting): Promise<ScrapedPage> {
  const data = await web.scrape(
    url,
    { formats: ['markdown'], mainContentOnly: false, excludeSelectors: ['nav', 'footer'] },
    accounting,
  );
  const markdown = (data.markdown || '').trim();
  if (!markdown) return blank('context_dev', 'empty', 'no markdown');
  const m = data.metadata;
  return {
    status: 'success',
    method: 'context_dev',
    markdown,
    title: m.title || extractTitle(markdown),
    author: m.author || null,
    publishedAt: validDate(m.publishedTime),
    links: parseMarkdownLinks(markdown),
    wordCount: countWords(markdown),
  };
}

function blank(method: ScrapedPage['method'], status: ScrapedPage['status'], error?: string): ScrapedPage {
  return { status, method, markdown: '', title: null, author: null, publishedAt: null, links: [], wordCount: 0, error };
}

function timeDatetime(html: string): string | null {
  return html.match(/<time[^>]+datetime=["']([^"']+)["']/i)?.[1] || null;
}

function validDate(s: string | null | undefined): string | null {
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function extractTitle(md: string): string | null {
  const h1 = md.match(/^\s*#\s+(.+)$/m);
  if (h1) return h1[1].trim().slice(0, 300);
  const first = md.split('\n').map((l) => l.trim()).find((l) => l.length > 0);
  return first ? first.replace(/^#+\s*/, '').slice(0, 300) : null;
}

function toLink(rawUrl: string, anchor: string | null, seen: Set<string>): ScrapedLink | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (seen.has(u.href)) return null;
    seen.add(u.href);
    return { target_url: u.href, target_domain: normalizeDomain(u.hostname) || u.hostname, anchor_text: anchor?.trim() || null };
  } catch {
    return null;
  }
}

function parseMarkdownLinks(md: string): ScrapedLink[] {
  const out: ScrapedLink[] = [];
  const seen = new Set<string>();
  const re = /\[([^\]]*?)\]\((https?:\/\/[^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    const link = toLink(m[2], m[1], seen);
    if (link) out.push(link);
  }
  return out;
}
