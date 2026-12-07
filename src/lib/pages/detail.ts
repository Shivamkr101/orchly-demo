/**
 * One page, everything Orchly knows about it: the payload behind the page drawer and inspect (kind page)
 * agent tool. Types only (no server imports), so the browser can use them.
 */
import type { PageRow, SourceFlags } from './fields';

export interface SeriesPoint {
  bucket: string;
  clicks: number; impressions: number; position: number | null; ctr: number | null;
  sessions: number; users: number; conversions: number; views: number;
  citations: number; prompts: number; ai_crawls: number; ai_visits: number;
}

export interface PageQuery {
  query: string;
  clicks: number; impressions: number; position: number | null;
  clicksPrev: number; impressionsPrev: number; positionPrev: number | null;
}

export interface PageCitation {
  promptId: string;
  prompt: string | null;
  citations: number;
  platforms: string[];
  avgPosition: number | null;
  lastCited: string;
}

export interface PageBot {
  agent: string;
  platform: string;
  kind: 'ai_citation' | 'ai_agent' | 'ai_indexing' | 'ai_training' | 'ai_referral';
  hits: number;
  hitsPrev: number;
  lastSeen: string;
}

/**
 * Parts of the payload added by paid features (the enrichers in lib/pages/extensions.ts). A feature
 * declares its fields by augmenting this interface; they are optional on PageDetail because an
 * edition may not have the feature.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface PageDetailExtensions {}

interface PageDetailCore {
  path: string;
  host: string | null;
  url: string | null;
  period: { date_from: string; date_to: string; prev_date_from: string; prev_date_to: string };
  sources: SourceFlags;
  /** The page's row as the table shows it: every metric, previous and change. */
  summary: PageRow | null;
  granularity: 'day' | 'week' | 'month';
  series: SeriesPoint[];
  queries: PageQuery[];
  queriesTotal: number;
  citations: PageCitation[];
  bots: PageBot[];
  /** The page's text as stored in page_content. */
  content: { markdown: string; headings: string[]; wordCount: number; lastCrawledAt: string | null } | null;
}

export type PageDetail = PageDetailCore & Partial<PageDetailExtensions>;
