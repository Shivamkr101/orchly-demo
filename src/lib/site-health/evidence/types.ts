/**
 * Site Health evidence: what a crawl cannot see from the page (indexing, Bing, bot errors, backlinks,
 * TLS), from the systems that know. A check declares the sources it `needs` and gets N/A with the
 * source's reason when one is missing; each source declares its freshness and is stored per site
 * (site_health_evidence), so a paid source is paid once per window. Pure; loaders are in ./sources.ts.
 */

export type EvidenceKey = 'search_console' | 'bing' | 'bot_logs' | 'backlinks' | 'tls';

/** Google's URL Inspection verdict for one page, keyed by page identity (normaliseUrl). */
export interface GoogleIndexState {
  coverageState: string | null;
  /** PASS, PARTIAL, FAIL, NEUTRAL as Google reports it. */
  verdict: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  inspectedAt: string | null;
  /** When Googlebot last fetched the page. Absent in older evidence. */
  lastCrawledAt?: string | null;
  /** Sitemaps Google saw the page in; empty means Google never found it in a sitemap. */
  sitemaps?: string[];
  /** Pages Google found linking to it (a sample, as Search Console reports). */
  referringPages?: number;
  /** Whether Google could fetch it: SUCCESSFUL, SOFT_404, BLOCKED_ROBOTS_TXT... */
  fetchState?: string | null;
  /** The Search Console property the page was inspected under (sc-domain:x.com or a URL prefix). */
  property?: string | null;
}

/**
 * The page's URL Inspection screen in Search Console, where a person presses "Request indexing".
 * There is no API for that request on ordinary pages, so the link is the fastest honest path.
 */
export function searchConsoleInspectLink(property: string, pageUrl: string): string {
  return `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(property)}&id=${encodeURIComponent(pageUrl)}`;
}

/** What Bing's GetUrlInfo knows about one page. */
export interface BingIndexState {
  /** Bing has the URL in its index data at all. */
  known: boolean;
  httpStatus: number | null;
  lastCrawledAt: string | null;
}

/** AI crawler requests to one page that got an error from the site in the window. */
export interface BotErrors {
  errors: number;
  total: number;
  bots: string[];
  statuses: number[];
}

/** A backlink that, by the backlink index, lands on a page answering an error. */
interface BrokenBacklink {
  from: string;
  domain: string;
  anchor: string;
  /** The page it points at, as the backlink index records it. */
  to: string;
  /** Status the index last saw on `to`. Our own crawl or probe confirms it before a check fails. */
  status: number | null;
  domainRank: number | null;
}

interface TlsState {
  /** ISO date the certificate stops being valid. */
  validTo: string | null;
  issuer: string | null;
  /** Hostnames the certificate covers. */
  names: string[];
  /** Why the handshake failed, when it did (expired, wrong host, self-signed). */
  error: string | null;
}

export interface EvidenceData {
  search_console: { pages: Record<string, GoogleIndexState> };
  bing: { pages: Record<string, BingIndexState> };
  bot_logs: { days: number; pages: Record<string, BotErrors> };
  backlinks: { links: BrokenBacklink[] };
  tls: TlsState;
}

/** One source's result for one site. */
export type EvidenceResult<K extends EvidenceKey = EvidenceKey> =
  | { ok: true; fetchedAt: string; data: EvidenceData[K] }
  | { ok: false; reason: string };

/** Everything a crawl has about a site beyond its pages. Every key present, ok or with a reason. */
export type SiteEvidence = { [K in EvidenceKey]: EvidenceResult<K> };

export interface EvidenceSourceInfo {
  key: EvidenceKey;
  label: string;
  /** What it lets Site Health check, in a person's words. */
  shows: string;
  /** Where a person makes it available: an integration, a tracking method, or nothing they can do. */
  connect: 'integrations' | 'ai_traffic' | null;
  /** What a person does to make it available, when it is not. */
  unlock: string;
}

export const EVIDENCE_SOURCES_INFO: Record<EvidenceKey, EvidenceSourceInfo> = {
  search_console: { key: 'search_console', label: 'Google Search Console', shows: 'Whether Google indexed each page, why not, and which canonical it chose.', connect: 'integrations', unlock: 'Connect Google Search Console and pick this site.' },
  bing: { key: 'bing', label: 'Bing Webmaster Tools', shows: 'Which pages Bing knows, which ChatGPT search and Copilot answer from.', connect: 'integrations', unlock: 'Connect Bing Webmaster Tools and pick this site.' },
  bot_logs: { key: 'bot_logs', label: 'AI crawler logs', shows: 'Pages where AI crawlers are refused or get server errors.', connect: 'ai_traffic', unlock: 'Install the Orchly WordPress plugin or the Cloudflare Worker to record AI crawler visits.' },
  backlinks: { key: 'backlinks', label: 'Backlink index', shows: 'Links from other sites that land on broken pages.', connect: null, unlock: 'Backlink data is not available for this workspace.' },
  tls: { key: 'tls', label: 'TLS certificate', shows: 'Whether the certificate is valid and when it expires.', connect: null, unlock: 'The site does not answer on HTTPS.' },
};

export const EVIDENCE_KEYS = Object.keys(EVIDENCE_SOURCES_INFO) as EvidenceKey[];

/** No evidence at all: what a context built without loading any (tests, a single page) carries. */
export function noEvidence(reason = 'not loaded for this run'): SiteEvidence {
  return Object.fromEntries(EVIDENCE_KEYS.map((k) => [k, { ok: false, reason }])) as SiteEvidence;
}
