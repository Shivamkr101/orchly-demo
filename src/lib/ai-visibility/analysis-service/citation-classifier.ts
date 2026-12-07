/**
 * Classifies a citation by `sourceType` (the kind of site, from its domain) and `contentType` (the
 * kind of page, from its path, title and source type). Heuristics rather than an LLM: the source is
 * decided by the domain anyway, and it keeps a citation-schema failure out of the brand-detection
 * call. The values must stay in sync with ContentType / SourceType in ../types.ts.
 */

import type { ContentType, SourceType } from '../types';
import { bareHost } from '@/lib/url';

/** True if `host` is exactly `base` or a subdomain of it. */
function isHost(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}

// Curated set of well-known news/media domains. Not exhaustive — anything not matched falls through
// to the blog/corporate heuristic, which is fine (the UI shows distributions, not absolutes).
const NEWS_DOMAINS = new Set([
  'nytimes.com', 'washingtonpost.com', 'wsj.com', 'bloomberg.com', 'reuters.com', 'apnews.com',
  'bbc.com', 'bbc.co.uk', 'cnn.com', 'cnbc.com', 'theguardian.com', 'forbes.com', 'fortune.com',
  'businessinsider.com', 'techcrunch.com', 'theverge.com', 'wired.com', 'engadget.com', 'zdnet.com',
  'venturebeat.com', 'arstechnica.com', 'mashable.com', 'gizmodo.com', 'axios.com', 'vox.com',
  'time.com', 'newsweek.com', 'economist.com', 'ft.com', 'fastcompany.com', 'inc.com',
  'entrepreneur.com', 'thenextweb.com', 'protocol.com', 'theinformation.com',
]);

const BLOG_PLATFORMS = ['wordpress.com', 'blogspot.com', 'tumblr.com', 'wixsite.com', 'weebly.com', 'ghost.io', 'webflow.io', 'hashnode.dev'];

/**
 * Classify a citation's source by its domain. Pure function of the host.
 */
function classifySourceType(domainOrUrl: string): SourceType {
  const host = bareHost(domainOrUrl) ?? '';
  if (!host) return 'other';

  // Explicit platforms
  if (isHost(host, 'reddit.com')) return 'reddit';
  if (isHost(host, 'youtube.com') || isHost(host, 'youtu.be')) return 'youtube';
  if (isHost(host, 'twitter.com') || isHost(host, 'x.com') || isHost(host, 't.co')) return 'x-twitter';
  if (isHost(host, 'facebook.com') || isHost(host, 'fb.com')) return 'facebook';
  if (isHost(host, 'instagram.com')) return 'instagram';
  if (isHost(host, 'tiktok.com')) return 'tiktok';
  if (isHost(host, 'linkedin.com')) return 'linkedin';
  if (isHost(host, 'github.com') || host.endsWith('.github.io')) return 'github';
  if (isHost(host, 'stackoverflow.com') || isHost(host, 'stackexchange.com') || host.endsWith('.stackexchange.com')) return 'stack-overflow';
  if (isHost(host, 'medium.com') || host.endsWith('.medium.com')) return 'medium';
  if (isHost(host, 'substack.com') || host.endsWith('.substack.com')) return 'substack';
  if (host === 'news.ycombinator.com') return 'hacker-news';
  if (isHost(host, 'quora.com')) return 'quora';
  if (isHost(host, 'wikipedia.org') || isHost(host, 'wikimedia.org') || isHost(host, 'wikidata.org') || isHost(host, 'fandom.com')) return 'wiki';

  // TLD / suffix based
  if (host.endsWith('.gov') || host.includes('.gov.') || host.endsWith('.mil')) return 'government';
  if (host.endsWith('.edu') || host.includes('.edu.') || host.includes('.ac.')) return 'academic';

  // News / media
  if (NEWS_DOMAINS.has(host) || host.startsWith('news.')) return 'news';

  // Blog signals
  if (BLOG_PLATFORMS.some((p) => isHost(host, p)) || host.startsWith('blog.') || host.includes('.blog')) return 'blog';

  // Fallback: commercial domains are treated as corporate, everything else 'other'
  const tld = host.split('.').pop() || '';
  if (['com', 'io', 'ai', 'co', 'app', 'dev', 'net', 'org'].includes(tld)) return 'corporate';
  return 'other';
}

/**
 * Classify a citation's content/page type from its URL path + title, using the already-resolved
 * sourceType as a prior (e.g. a youtube source is almost always a video).
 */
function classifyContentType(opts: { url?: string | null; title?: string | null; sourceType: SourceType }): ContentType {
  // Coalesced here rather than with default params, which only fire on `undefined`: Google AI
  // Mode citations carry `title: null`, and a throw here comes after the scrape is paid for and
  // stored, so the retry would buy it again.
  const { sourceType } = opts;
  const url = opts.url ?? '';
  const title = opts.title ?? '';

  // Strong priors straight from the source
  if (sourceType === 'youtube') return 'video';
  if (sourceType === 'reddit' || sourceType === 'quora' || sourceType === 'hacker-news' || sourceType === 'stack-overflow') return 'forum';
  if (sourceType === 'wiki') return 'wiki';
  if (sourceType === 'x-twitter' || sourceType === 'facebook' || sourceType === 'instagram' || sourceType === 'tiktok' || sourceType === 'linkedin') return 'social';

  let path = '';
  try {
    path = new URL(url.includes('://') ? url : `https://${url}`).pathname.toLowerCase();
  } catch {
    path = (url || '').toLowerCase();
  }
  const t = title.toLowerCase();
  const hay = `${t} ${path}`;

  // URL-path signals (high precision)
  if (/\/(docs|documentation|api-?reference|developer|developers|reference|manual)(\/|$)/.test(path)) return 'docs';
  if (/\/(pricing|plans)(\/|$)/.test(path)) return 'product';
  if (/\/(product|products|features|solutions|platform)(\/|$)/.test(path)) return 'product';
  if (/\/(blog|news|press|newsroom|articles?)(\/|$)/.test(path) && sourceType === 'news') return 'news';
  if (/\/(glossary|terms|definitions?)(\/|$)/.test(path)) return 'glossary';
  if (/\/(faq|faqs|help|support)(\/|$)/.test(path)) return 'faq';
  if (/\/reviews?(\/|$)/.test(path)) return 'review';

  // Title signals (ordered most- to least- specific)
  if (/\bpress release\b|\bannounces?\b|\bannouncement\b/.test(hay)) return 'press-release';
  if (/\bcase stud(y|ies)\b/.test(hay)) return 'case-study';
  if (/\binterview\b|\bq&a\b|\bask me anything\b|\bama\b/.test(hay)) return 'interview';
  if (/\bpodcast\b|\bepisode\b/.test(hay)) return 'podcast';
  if (/\binfographic\b/.test(hay)) return 'infographic';
  if (/\b(white\s?paper|research|study|survey|benchmark report)\b/.test(hay)) return 'research';
  if (/\b(annual|quarterly|industry|market)\s+report\b|\breport\s+\d{4}\b/.test(hay)) return 'report';
  if (/\b(vs\.?|versus)\b|\bcomparison\b|\bcompared?\b/.test(hay)) return 'comparison';
  if (/\b\d+\s+best\b|\bbest\s+\d+\b|\btop\s+\d+\b|\b\d+\s+(tools?|options?|alternatives?|software|apps?|platforms?)\b/.test(hay)) return 'listicle';
  if (/\b(how to|how-to|step[-\s]by[-\s]step|tutorial|guide to|ultimate guide|getting started|setup|set up)\b/.test(hay)) return 'how-to';
  if (/\breviews?\b|\breviewed\b|\bhands[-\s]?on\b|\btested\b|\bwe tried\b|\bworth it\b/.test(hay)) return 'review';
  if (/\bwhat is\b|\bwhat are\b|\bdefinition\b|\bmeaning of\b|\bexplained\b/.test(hay)) return 'glossary';
  if (/\b(best|top)\b.*\b(tools?|software|apps?|platforms?|alternatives?|options?)\b/.test(hay)) return 'listicle';

  // Source-type fallbacks
  if (sourceType === 'news') return 'news';
  if (sourceType === 'medium' || sourceType === 'substack' || sourceType === 'blog') return 'other';
  if (sourceType === 'github') return 'docs';

  return 'other';
}

/**
 * Classify a citation into both source + content type. Domain drives source; URL/title drive content.
 */
export function classifyCitation(c: { domain?: string | null; url?: string | null; title?: string | null }): {
  contentType: ContentType;
  sourceType: SourceType;
} {
  const sourceType = classifySourceType(c.domain || c.url || '');
  const contentType = classifyContentType({ url: c.url, title: c.title, sourceType });
  return { contentType, sourceType };
}
