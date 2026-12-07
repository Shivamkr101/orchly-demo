/**
 * Turns an engine's answer into plain text and a citation list. Pure functions, one per answer
 * shape: each engine reports its sources differently, but every citation is stored with a
 * normalized URL and domain, so the same page cited twice is counted once.
 */
import type {
  BrightdataChatGPTResponse,
  BrightdataGoogleAIResponse,
  BrightdataPerplexityResponse,
  ExtractedCitation,
} from '../types';
import { bareHost, canonicalUrl } from '@/lib/url';
import { log } from '@/lib/log';

const logger = log.child({ route: 'brightdata' });

/** ChatGPT's own domains: a link to one of these is the page itself, never a cited source. */
const CHATGPT_OWN_DOMAINS = new Set(['chatgpt.com', 'chat.openai.com', 'cdn.oaistatic.com', 'oaistatic.com']);

/** Google's own pages and trackers. An answer links to them for navigation, not as a source. */
const GOOGLE_INTERNAL_DOMAINS = [
  'myactivity.google.com',
  'accounts.google.com',
  'support.google.com',
  'policies.google.com',
  'safety.google.com',
  'about.google.com',
  'gemini.google.com',
  'google.com/maps',
  'googletagmanager.com',
  'gstatic.com',
  'googleusercontent.com',
  'google-analytics.com',
  'doubleclick.net',
  'googleadservices.com',
];

const GOOGLE_INTERNAL_PATHS = ['/myactivity', '/accounts', '/support', '/policies', '/safety', '/about', '/maps', '/search?', '/url?'];

type Loose = Record<string, unknown>;

function isLoose(v: unknown): v is Loose {
  return typeof v === 'object' && v !== null;
}

/** The first of `keys` that holds a non-empty string. Vendor link objects vary in field names. */
function pick(o: Loose, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = o[key];
    if (typeof v === 'string' && v) return v;
  }
  return undefined;
}

function shouldExcludeCitation(url: string, domain?: string): boolean {
  if (!url) return true;
  const lowerUrl = url.toLowerCase();
  const lowerDomain = domain?.toLowerCase() || '';
  if (GOOGLE_INTERNAL_DOMAINS.some((d) => lowerUrl.includes(d) || lowerDomain.includes(d))) return true;
  return lowerUrl.includes('google.com') && GOOGLE_INTERNAL_PATHS.some((p) => lowerUrl.includes(p));
}

/**
 * Citations collected in order, deduplicated by normalized URL. `build` returns null to skip a URL
 * without marking it seen; a URL that does not parse is skipped.
 */
class CitationList {
  readonly items: ExtractedCitation[] = [];
  private readonly seen = new Set<string>();

  add(rawUrl: string, what: string, build: (url: string, hostname: string) => ExtractedCitation | null): void {
    try {
      const url = canonicalUrl(rawUrl);
      if (this.seen.has(url)) return;
      const citation = build(url, new URL(url).hostname);
      if (!citation) return;
      this.items.push(citation);
      this.seen.add(url);
    } catch {
      logger.debug(`Invalid URL in ${what}`, { url: rawUrl });
    }
  }
}

/** ChatGPT: links_attached, then references, then search_sources. */
export function extractChatGPTCitations(
  response: Pick<BrightdataChatGPTResponse, 'links_attached'> & {
    references?: readonly unknown[] | null;
    search_sources?: readonly unknown[] | null;
  },
): ExtractedCitation[] {
  const list = new CitationList();

  for (const item of response.links_attached ?? []) {
    const url = typeof item === 'string' ? item : item?.url;
    if (!url) continue;
    list.add(url, 'links_attached', (u, host) => ({
      url: u, domain: bareHost(host) ?? host, position: list.items.length + 1, type: 'direct',
    }));
  }

  if (Array.isArray(response.references)) {
    for (const ref of response.references) {
      if (!isLoose(ref)) continue;
      const url = pick(ref, 'url', 'link');
      if (!url) continue;
      list.add(url, 'references', (u, host) => ({
        url: u,
        domain: bareHost(host) ?? host,
        title: pick(ref, 'title', 'name'),
        snippet: pick(ref, 'snippet', 'description'),
        position: list.items.length + 1,
        type: 'reference',
      }));
    }
  }

  if (Array.isArray(response.search_sources)) {
    for (const source of response.search_sources) {
      if (!isLoose(source)) continue;
      const url = pick(source, 'url');
      if (!url) continue;
      list.add(url, 'search_sources', (u, host) => ({
        url: u,
        domain: bareHost(host) ?? host,
        title: pick(source, 'title'),
        snippet: pick(source, 'snippet'),
        position: list.items.length + 1,
        type: 'organic',
      }));
    }
  }

  // Bright Data's ChatGPT links include ChatGPT's own page assets (chatgpt.com/.../assets/*.js),
  // at times most of the list. They are not sources.
  return list.items
    .filter((c) => !CHATGPT_OWN_DOMAINS.has(c.domain))
    .map((c, i) => ({ ...c, position: i + 1 }));
}

/** Perplexity: its citations array, then sources (which carry descriptions). */
export function extractPerplexityCitations(
  response: Partial<Pick<BrightdataPerplexityResponse, 'citations' | 'sources'>>,
): ExtractedCitation[] {
  const list = new CitationList();

  for (const citation of response.citations ?? []) {
    if (!citation.url) continue;
    list.add(citation.url, 'Perplexity citations', (u, host) => ({
      url: u,
      domain: bareHost(citation.domain || host) ?? host,
      title: citation.title,
      position: parseInt(citation.position) || list.items.length + 1,
      type: 'direct',
    }));
  }

  for (const source of response.sources ?? []) {
    if (!source.url) continue;
    list.add(source.url, 'Perplexity sources', (u, host) => ({
      url: u,
      domain: bareHost(host) ?? host,
      title: source.title,
      snippet: source.description || undefined,
      position: source.position || list.items.length + 1,
      type: 'reference',
    }));
  }

  return list.items;
}

/** Google AI Mode: the citations it marks as cited, then links_attached minus Google's own pages. */
export function extractGoogleAICitations(
  response: Pick<BrightdataGoogleAIResponse, 'citations' | 'links_attached'>,
): ExtractedCitation[] {
  const list = new CitationList();

  (response.citations ?? []).forEach((citation, index) => {
    if (!citation.url || !citation.cited) return;
    list.add(citation.url, 'Google AI citations', (u, host) => ({
      url: u,
      domain: bareHost(citation.domain || host) ?? host,
      title: citation.title,
      snippet: citation.description || undefined,
      position: index + 1,
      type: 'direct',
    }));
  });

  for (const link of response.links_attached ?? []) {
    if (!link.url) continue;
    if (
      link.url.includes('google.com/search') ||
      link.url.includes('policies.google.com') ||
      link.url.includes('support.google.com')
    ) continue;
    list.add(link.url, 'Google AI links_attached', (u, host) => ({
      url: u,
      domain: bareHost(host) ?? host,
      title: link.text,
      position: link.position || list.items.length + 1,
      type: 'reference',
    }));
  }

  return list.items;
}

/** Gemini sends HTML only, so its sources are the outbound links in the answer. */
export function extractCitationsFromHTML(html: string): ExtractedCitation[] {
  const list = new CitationList();
  const linkRegex = /href=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null) {
    const url = match[1];
    if (!url.startsWith('http') || shouldExcludeCitation(url)) continue;
    list.add(url, 'Gemini response', (u, host) => {
      const domain = bareHost(host) ?? host;
      // Normalizing can unwrap a redirect into one of Google's own pages.
      if (shouldExcludeCitation(u, domain)) return null;
      return { url: u, domain, position: list.items.length + 1, type: 'direct' };
    });
  }
  return list.items;
}

/**
 * Google AI Overview: the overview's own cited sources, else the top five organic results. The
 * items vary in shape between dataset versions, so every field is read defensively.
 */
export function extractAIOverviewCitations(
  aioCitations: readonly unknown[] | undefined,
  organic: readonly unknown[] | undefined,
): { citations: ExtractedCitation[]; fromCitations: boolean } {
  const list = new CitationList();
  const fromCitations = (aioCitations?.length ?? 0) > 0;
  const source = fromCitations ? aioCitations! : (organic ?? []).slice(0, 5);

  source.forEach((c, idx) => {
    const item = isLoose(c) ? c : null;
    const rawUrl = typeof c === 'string' ? c : (item && pick(item, 'url', 'link', 'source_url')) || '';
    if (!rawUrl) return;
    list.add(rawUrl, 'AI Overview citations', (u, host) => ({
      url: u,
      domain: bareHost(host) ?? host,
      title: item ? pick(item, 'title', 'source', 'name') : undefined,
      snippet: item ? pick(item, 'description', 'snippet') : undefined,
      position: idx + 1,
      type: fromCitations ? 'direct' : 'organic',
    }));
  });

  return { citations: list.items, fromCitations };
}

/** Claude: the pages its own web search returned. */
export function extractCitationsFromSources(
  sources: ReadonlyArray<{ sourceType?: string; url?: string; title?: string }>,
): ExtractedCitation[] {
  const list = new CitationList();
  for (const source of sources) {
    if (source.sourceType !== 'url' || !source.url?.startsWith('http')) continue;
    list.add(source.url, 'source', (u, host) => {
      const domain = bareHost(host) ?? host;
      if (shouldExcludeCitation(u, domain)) return null;
      return { url: u, domain, title: source.title, position: list.items.length, type: 'direct' };
    });
  }
  return list.items;
}

/**
 * Links written into a plain-text answer, for an engine that returns no structured sources:
 * markdown links, then bare URLs, then "Source: url" and "[1]: url" footnotes.
 */
export function extractCitationsFromText(text: string): ExtractedCitation[] {
  const list = new CitationList();
  let position = 0;
  let match: RegExpExecArray | null;

  const add = (url: string, type: ExtractedCitation['type'], title?: string) =>
    list.add(url, 'answer text', (u, host) => {
      const domain = bareHost(host) ?? host;
      if (shouldExcludeCitation(u, domain)) return null;
      return { url: u, domain, title, position: position++, type };
    });

  const markdownLinkRegex = /\[([^\]]+)\]\(([^)]+)\)/g;
  while ((match = markdownLinkRegex.exec(text)) !== null) {
    const [, linkText, url] = match;
    if (url && url.startsWith('http')) add(url, 'direct', linkText !== url ? linkText : undefined);
  }

  const urlRegex = /https?:\/\/[^\s)\]"']+/g;
  while ((match = urlRegex.exec(text)) !== null) {
    add(match[0].replace(/[.,;!?]+$/, ''), 'reference');
  }

  const footnotePatterns = [
    /\(Source:\s*([^)]+)\)/gi,
    /Source:\s*(https?:\/\/[^\s]+)/gi,
    /\[(\d+)\]:\s*(https?:\/\/[^\s]+)/gi,
  ];
  for (const pattern of footnotePatterns) {
    while ((match = pattern.exec(text)) !== null) {
      const url = match[1] || match[2];
      if (url && url.startsWith('http')) add(url, 'reference');
    }
  }

  return list.items;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Gemini's answer HTML also carries JSON-escaped characters, decoded here as well. */
export function extractTextFromGeminiHTML(html: string): string {
  return stripTags(html)
    .replace(/\\u003e/g, '>')
    .replace(/\\u003c/g, '<')
    .replace(/\\u0026/g, '&')
    .replace(/\\n/g, '\n')
    .replace(/\s+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim();
}

/** The fallback when an engine sent HTML but no text. */
export function stripBasicHTML(html: string | undefined | null): string {
  if (!html) return '';
  return stripTags(html).replace(/\s+/g, ' ').trim();
}
