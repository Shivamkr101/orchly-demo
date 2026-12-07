/**
 * Reads a page with a plain HTTP fetch and turns its HTML into markdown: free, and enough for most
 * server-rendered sites. The fallback when no web data provider is configured, and the first try
 * where a paid scrape is the fallback.
 */
import TurndownService from 'turndown';
import { safeFetch } from '@/lib/security/safe-fetch';

export interface PlainPage {
  markdown: string;
  html: string;
  title: string | null;
  description: string | null;
}

/** `blocked`: refused (403, 429, 503); `empty`: not HTML; `failed`: any other bad answer. */
export class PlainPageError extends Error {
  constructor(message: string, readonly kind: 'blocked' | 'empty' | 'failed', readonly httpStatus: number | null = null) {
    super(message);
  }
}

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });

/** Throws PlainPageError when the page does not answer with HTML. */
export async function fetchPlainPage(url: string, { timeoutMs = 7000 } = {}): Promise<PlainPage> {
  // Any host is possible (cited pages, a URL typed in onboarding), so the fetch is SSRF-safe.
  const resp = await safeFetch(
    url,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; OrchlyBot/1.0; +https://orchly.ai)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    },
    { timeoutMs },
  );
  if (!resp.ok) throw new PlainPageError(`http ${resp.status}`, [403, 429, 503].includes(resp.status) ? 'blocked' : 'failed', resp.status);
  const type = resp.headers.get('content-type') || '';
  if (!type.includes('html')) throw new PlainPageError(`content-type ${type}`, 'empty');

  return pageFromHtml(await resp.text());
}

/** Markdown, title and description from a page's HTML. */
export function pageFromHtml(html: string): PlainPage {
  return {
    markdown: turndown.turndown(stripBoilerplate(html)).replace(/\n{3,}/g, '\n\n').trim(),
    html,
    title: (metaContent(html, 'og:title') || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim().slice(0, 300) || null,
    description: metaContent(html, 'description') || metaContent(html, 'og:description'),
  };
}

export function countWords(s: string): number {
  const t = s.trim();
  return t ? t.split(/\s+/).length : 0;
}

export function metaContent(html: string, prop: string): string | null {
  const esc = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (
    html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${esc}["'][^>]+content=["']([^"']+)["']`, 'i'))?.[1] ||
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${esc}["']`, 'i'))?.[1] ||
    null
  );
}

function stripBoilerplate(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ' ');
}
