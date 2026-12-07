/**
 * Google search through Bright Data: the Google SERP dataset first, the SERP API zone when the
 * dataset fails or has no organic results. Callers read organic results, People also ask, related
 * searches and the AI Overview (aio_text, aio_citations) from the answer.
 */

import { readSnapshot, scrapeDataset, zoneRequest } from '@/lib/brightdata/client';
import { reserveBrightdataRecords } from '@/lib/brightdata/daily-budget';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

export interface BrightDataGoogleSearchOptions {
  keyword: string;
  country?: string; // ISO country code (e.g., "US", "GB")
  language?: string; // Language code (e.g., "en", "es")
  deviceType?: 'desktop' | 'mobile'; // Default: desktop
  numResults?: number; // Number of results (default: 10)
  startPage?: number; // Start page (default: 1)
  endPage?: number; // End page (default: 1)
}

export interface BrightDataGoogleSearchResponse {
  url: string;
  keyword: string;
  general: {
    search_engine: string;
    language: string;
    location: string;
    search_type: string;
    page_title: string;
    datetime: string;
    query: string;
  };
  related?: Array<{
    rank: number;
    link: string;
    text: string;
  }>;
  organic?: Array<{
    url: string;
    rank: number;
    link: string;
    title: string;
    description: string;
  }>;
  people_also_ask?: Array<{
    question: string;
    snippet?: string;
    link?: string;
    title?: string;
  }>;
  pagination?: unknown[];
  navigation?: Array<{
    title: string;
    link: string;
  }>;
  language?: string | null;
  country?: string;
  page_html?: string;
  aio_text?: string; // AI Overview text
  aio_citations?: unknown[]; // AI Overview cited sources (the domains/pages the AIO actually cites)
  timestamp?: string;
  input?: {
    url: string;
    keyword: string;
    country: string;
    start_page: number;
    end_page: number;
    brd_mobile: string;
    include_paginated_html: boolean;
    language: string;
    uule: string;
  };
  error?: string;
  snapshot_id?: string; // Async response indicator
  message?: string; // Status message
  job_id?: string; // Job ID for polling
}

/** Bright Data's Google search dataset. */
const GOOGLE_SEARCH_DATASET_ID = 'gd_mfz5x93lmsjjjylob';
/** The account's SERP API zone (Bright Data dashboard, Proxies & Scraping); unset turns the fallback off. */
const serpZone = () => process.env.BRIGHTDATA_SERP_ZONE?.trim() || null;
/** A queued search is read every few seconds for up to 15 minutes, the longest Bright Data has taken. */
const POLL_INTERVAL_MS = 5_000;
const POLL_MAX_MS = 15 * 60_000;
/** An answer without organic results is sometimes incomplete; one retry after a short pause fixes most. */
const RETRY_AFTER_MS = 5_000;

const logger = log.child({ source: 'brightdata-google-search' });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const hasOrganic = (r: BrightDataGoogleSearchResponse) => (r.organic?.length ?? 0) > 0;
const hasFeatures = (r: BrightDataGoogleSearchResponse) =>
  !!r.aio_text?.trim() || (r.people_also_ask?.length ?? 0) > 0 || (r.related?.length ?? 0) > 0;

/** The search, from records Bright Data returned; throws on an error record. */
function firstResult(records: BrightDataGoogleSearchResponse[]): BrightDataGoogleSearchResponse | null {
  const result = records[0];
  if (!result) return null;
  if (result.error) throw new Error(`BrightData Google Search error: ${result.error}`);
  return result;
}

/** Read a queued search until it holds organic results or other SERP features. */
async function waitForSnapshot(snapshotId: string): Promise<BrightDataGoogleSearchResponse> {
  const deadline = Date.now() + POLL_MAX_MS;
  while (Date.now() < deadline) {
    const records = await readSnapshot<BrightDataGoogleSearchResponse>(`Google search snapshot ${snapshotId}`, snapshotId);
    const result = records && firstResult(records);
    if (result && (hasOrganic(result) || hasFeatures(result))) return result;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`BrightData Google search snapshot ${snapshotId} was not ready after ${POLL_MAX_MS / 60_000} minutes`);
}

/**
 * The SERP API's parsed_light answer: organic results only, but fast. The fallback when the dataset
 * fails or answers without organic results.
 */
async function serpSearch(options: BrightDataGoogleSearchOptions, zone: string): Promise<BrightDataGoogleSearchResponse> {
  const params = new URLSearchParams({
    q: options.keyword,
    hl: options.language || 'en',
    gl: options.country || 'us',
    num: String(options.numResults || 10),
  });
  const searchUrl = `https://www.google.com/search?${params}`;
  const data = await zoneRequest<{ organic?: { link: string; title: string; description: string }[] }>(
    `SERP API search for "${options.keyword.slice(0, 50)}"`,
    { zone, url: searchUrl, format: 'raw', data_format: 'parsed_light' },
  );
  return {
    url: searchUrl,
    keyword: options.keyword,
    general: {
      search_engine: 'google',
      language: options.language || 'en',
      location: options.country || 'us',
      search_type: 'web',
      page_title: `Google Search - ${options.keyword}`,
      datetime: new Date().toISOString(),
      query: options.keyword,
    },
    organic: (data.organic ?? []).map((item, index) => ({
      url: item.link,
      rank: index + 1,
      link: item.link,
      title: item.title,
      description: item.description,
    })),
    // parsed_light carries no People Also Ask or AI Overview: the price of its speed.
    people_also_ask: [],
    related: [],
  };
}

/** The SERP API answer, or `onFailure`'s when no zone is set or the SERP API fails too. */
async function withSerpFallback(options: BrightDataGoogleSearchOptions, reason: string, onFailure: () => BrightDataGoogleSearchResponse | never): Promise<BrightDataGoogleSearchResponse> {
  const zone = serpZone();
  if (!zone) return onFailure();
  logger.info('falling back to the SERP API', { reason });
  try {
    return await serpSearch(options, zone);
  } catch (error) {
    logger.warn('SERP API fallback failed', { reason, error: errorMessage(error) });
    return onFailure();
  }
}

/** One dataset search: its result, or null when Bright Data answered with no records. */
async function datasetSearch(options: BrightDataGoogleSearchOptions, datasetId: string): Promise<BrightDataGoogleSearchResponse | null> {
  const result = await scrapeDataset<BrightDataGoogleSearchResponse>({
    what: `Google search for "${options.keyword.slice(0, 50)}"`,
    datasetId,
    input: [{
      url: 'https://www.google.com/',
      keyword: options.keyword,
      brd_mobile: options.deviceType === 'mobile' ? 'mobile' : 'desktop',
      include_paginated_html: false,
      end_page: options.endPage || options.startPage || 1,
      start_page: options.startPage || 1,
      country: options.country || 'US',
      language: options.language || '',
      uule: '',
    }],
  });
  return result.kind === 'snapshot' ? waitForSnapshot(result.snapshotId) : firstResult(result.records);
}

/**
 * Google search through Bright Data's dataset. It answers at once or queues the search, in which case
 * this waits for it. An answer without organic results is retried once; when the dataset fails, or
 * still has no organic results, the SERP API answers instead when BRIGHTDATA_SERP_ZONE names a zone. Each attempt is reserved against the
 * daily Bright Data record budget before it is bought.
 */
export async function performBrightDataGoogleSearch(
  options: BrightDataGoogleSearchOptions,
  datasetId: string = GOOGLE_SEARCH_DATASET_ID,
): Promise<BrightDataGoogleSearchResponse> {
  await reserveBrightdataRecords(1, 'google-search');
  let result: BrightDataGoogleSearchResponse | null;
  try {
    result = await datasetSearch(options, datasetId);
  } catch (error) {
    return withSerpFallback(options, `dataset failed: ${errorMessage(error)}`, () => { throw error; });
  }
  if (!result) {
    return withSerpFallback(options, 'dataset returned no records', () => { throw new Error('BrightData Google Search returned no results and the SERP API fallback failed'); });
  }
  if (hasOrganic(result)) return result;

  await sleep(RETRY_AFTER_MS);
  await reserveBrightdataRecords(1, 'google-search');
  const retried = await datasetSearch(options, datasetId).catch((error: unknown) => {
    logger.warn('retry without organic results failed', { error: errorMessage(error) });
    return null;
  });
  if (retried && hasOrganic(retried)) return retried;
  const best = result;
  return withSerpFallback(options, 'no organic results after a retry', () => best);
}
