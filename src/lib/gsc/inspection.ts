/**
 * Google URL Inspection API client (one URL per call; 2,000/day + 600/min per property).
 * Reuses the OAuth token handling from ./client. Returns a normalized row ready to upsert into gsc_pages.
 */
import { getActiveGscToken, type GscConnection } from './client';
import { fetchWithRetry } from '@/lib/http/retry';
import type { Db } from '@/lib/supabase/db';

const INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

/** Thrown when the property's daily inspection quota is exhausted — the sync should stop for the day. */
export class InspectionQuotaError extends Error {
  constructor(msg = 'URL Inspection daily quota exhausted') { super(msg); this.name = 'InspectionQuotaError'; }
}

export interface InspectionRow {
  coverage_state: string | null;
  indexing_status: string | null;
  verdict: string | null;
  robots_state: string | null;
  page_fetch_state: string | null;
  google_canonical: string | null;
  user_canonical: string | null;
  crawled_as: string | null;
  last_crawled_at: string | null;
  is_mobile_friendly: boolean | null;
  rich_result_types: string[];
  rich_results_verdict: string | null;
  inspection_result_link: string | null;
  sitemaps: string[];        // sitemap(s) that reference this URL (indexStatusResult.sitemap)
  referring_urls: string[];  // URLs Google found linking to this page (indexStatusResult.referringUrls)
}

/** The part of a URL Inspection response this module stores. */
interface InspectionResult {
  inspectionResultLink?: string;
  indexStatusResult?: {
    coverageState?: string; indexingState?: string; verdict?: string; robotsTxtState?: string; pageFetchState?: string;
    googleCanonical?: string; userCanonical?: string; crawledAs?: string; lastCrawlTime?: string;
    sitemap?: string[]; referringUrls?: string[];
  };
  richResultsResult?: { verdict?: string; detectedItems?: { richResultType?: string }[] };
  mobileUsabilityResult?: { verdict?: string };
}

function mapInspection(result: InspectionResult | undefined): InspectionRow {
  const idx = result?.indexStatusResult ?? {};
  const rich = result?.richResultsResult ?? {};
  const mobile = result?.mobileUsabilityResult ?? {};
  return {
    coverage_state: idx.coverageState ?? null,
    indexing_status: idx.indexingState ?? null,
    verdict: idx.verdict ?? null,
    robots_state: idx.robotsTxtState ?? null,
    page_fetch_state: idx.pageFetchState ?? null,
    google_canonical: idx.googleCanonical ?? null,
    user_canonical: idx.userCanonical ?? null,
    crawled_as: idx.crawledAs ?? null,
    last_crawled_at: idx.lastCrawlTime ?? null,
    is_mobile_friendly: mobile.verdict ? mobile.verdict === 'PASS' : null,
    rich_result_types: Array.isArray(rich.detectedItems) ? rich.detectedItems.map((d) => d.richResultType).filter((t): t is string => !!t) : [],
    rich_results_verdict: rich.verdict ?? null,
    inspection_result_link: result?.inspectionResultLink ?? null,
    sitemaps: Array.isArray(idx.sitemap) ? idx.sitemap : [],
    referring_urls: Array.isArray(idx.referringUrls) ? idx.referringUrls : [],
  };
}

/** Inspect one URL. Refreshes token on 401; backs off on 429 (per-minute); throws InspectionQuotaError if exhausted. */
export async function inspectUrl(
  admin: Db,
  connection: GscConnection,
  siteUrl: string,
  inspectionUrl: string,
): Promise<InspectionRow> {
  let token = await getActiveGscToken(admin, connection);
  const body = JSON.stringify({ inspectionUrl, siteUrl, languageCode: 'en-US' });
  const send = (t: string) => fetch(INSPECT_URL, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body });

  // 429 is the per-minute limit, which a few waits outlast; one that persists is the daily quota.
  const res = await fetchWithRetry(async () => {
    const first = await send(token);
    if (first.status !== 401) return first;
    token = await getActiveGscToken(admin, { ...connection, oauth_data: { ...connection.oauth_data, issued_at: 0 } });
    return send(token);
  }, { retryOn: (status) => status === 429, baseDelayMs: 2000 });
  if (res.status === 429) throw new InspectionQuotaError();

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`URL Inspection ${res.status}: ${t.slice(0, 300)}`);
  }
  const json = (await res.json()) as { inspectionResult?: InspectionResult } | null;
  return mapInspection(json?.inspectionResult);
}
