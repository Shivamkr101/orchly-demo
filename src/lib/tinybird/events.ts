/**
 * Typed shapes for the Tinybird event datasources. These MUST match the SCHEMA blocks in
 * tinybird/datasources/events_*.datasource. brand_id is the canonical identity (resolved in Postgres).
 * event_time format is "YYYY-MM-DD HH:MM:SS" (UTC). Send rank/first_position = 0 when unknown.
 */

export type Platform =
  | 'chatgpt' | 'perplexity' | 'gemini' | 'google_ai_overview' | 'google_ai_mode' | 'claude' | string;
export type MeasurementSurface = 'ui_scrape' | 'api';
type MentionType = 'named_recommendation' | 'passing_reference' | 'comparison';

export interface ExecutionEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  prompt_id: string;
  platform: Platform;
  country: string;
  measurement_surface: MeasurementSurface;
  status: 'completed' | 'failed';
  execution_duration_ms: number;
  cost_usd: number;
  total_brands_detected: number;
  total_brand_mentions: number;
  event_time: string;
}

/** One row per product card in a shopping carousel. brand_id = zero-UUID for "Unbranded / Other". */
export interface ShoppingProductEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  prompt_id: string;
  platform: Platform;
  country: string;
  event_time: string;
  brand_id: string;
  brand_name: string;
  detected_title: string;
  product_id: string;
  product_title: string;
  position: number;          // 1-based card slot (0 = unknown)
  position_bucket: string;   // first | second | third | 4plus | unknown
  price: number;             // parsed headline (0 if unparseable)
  price_min: number;
  price_max: number;
  price_string: string;
  currency: string;          // ISO 4217 ('' if unknown)
  rating: number;
  reviews: number;
  merchant_count: number;
  image_url: string;
  link: string;
  tag: string;
  is_primary_brand: 0 | 1;
}

/**
 * One row per product per answer, from the answer text and/or the carousel (docs/features/shopping-visibility.md).
 * product_id is the SEEN id; the canonical product is applied at query time via dim_shopping_products.
 */
export interface ProductMentionEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  prompt_id: string;
  platform: Platform;
  country: string;
  event_time: string;
  product_id: string;
  brand_id: string;
  brand_name: string;
  product_name: string;
  position: number;          // 1-based rank among the answer's products; 1 = top recommendation
  source: 'answer' | 'carousel' | 'both';
  mentioned_price: number;   // price the AI quoted (0 if none)
  currency: string;
  rating: number;
  reviews: number;
  image_url: string;
  context: string;           // verified quote, <= 300 chars
  is_own: 0 | 1;
}

/** Product identity dimension row (ReplacingMergeTree on version). */
export interface ProductDimRow {
  workspace_id: string;
  product_id: string;
  canonical_id: string;
  is_catalog: 0 | 1;
  title: string;
  brand_id: string;
  category_ids: string[];
  catalog_price: number;
  catalog_price_max: number;
  currency: string;
  is_deleted: 0 | 1;
  version: number;
}

/** One row per purchasing_option (product x merchant x execution). */
export interface ShoppingMerchantEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  prompt_id: string;
  platform: Platform;
  country: string;
  event_time: string;
  merchant_id: string;
  merchant_name: string;
  merchant_domain: string;
  brand_id: string;
  product_id: string;
  position: number;
  price: number;
  price_string: string;
  currency: string;
  buy_link: string;
}

export interface MentionEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  prompt_id: string;
  platform: Platform;
  country: string;
  event_time: string;
  brand_id: string;
  brand_name: string;
  detected_name: string;
  detected_domain: string;
  is_primary_brand: 0 | 1;
  brand_type: string;       // own | competitor | discovered
  mention_type: MentionType;
  mention_count: number;
  rank: number;             // 0 = unknown
  first_position: number;   // 0 = unknown
  sentiment_score: number;  // 100 positive, 50 neutral, 0 negative (derived from sentiment_label)
  sentiment_label: string;  // positive | negative | neutral
  confidence_score: number; // 0-1
  context: string;          // evidence snippet (the sentence where the brand was mentioned)
}

export interface CitationEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  platform: Platform;
  country: string;
  event_time: string;
  source_domain: string;
  brand_id: string | null;  // set when the source maps to a known brand
  url: string;
  title: string;
  position: number;
  content_type: string;
  source_type: string;
  is_primary_domain: 0 | 1;
}

export interface FanoutEvent {
  execution_id: string;
  workspace_id: string;
  topic_id: string;
  prompt_id: string;
  platform: Platform;
  country: string;
  event_time: string;
  query_text: string;
  query_normalized: string;
  query_index: number;
}

/** A brand mentioned INSIDE a cited article (true mentions only; resolved to canonical brand_id). */
export interface CitationMentionEvent {
  workspace_id: string;
  normalized_url: string;
  source_domain: string;
  brand_id: string;
  is_primary_brand: 0 | 1;
  ref_source: 'link' | 'text' | 'branded_url';
  event_time: string;
}

/**
 * Google Search Console atomic fact — one row per (date, query, page, country, device) for a site.
 * date is "YYYY-MM-DD"; ingested_at is "YYYY-MM-DD HH:MM:SS" (UTC). Store sum_position = position*impressions;
 * ctr and position are derived on read. See tinybird/datasources/gsc_facts.datasource.
 */
export interface GscFactEvent {
  workspace_id: string;
  site_url: string;
  date: string;          // YYYY-MM-DD
  query: string;
  page: string;
  country: string;       // ISO-3166-1 alpha-3 lowercase, as GSC returns ('usa','gbr',...) or ''
  device: string;        // desktop | mobile | tablet
  clicks: number;
  impressions: number;
  sum_position: number;  // position * impressions
  ingested_at: string;   // YYYY-MM-DD HH:MM:SS
}

/** GSC accurate headline totals — one row per (date, country, device). See gsc_totals_daily.datasource. */
export interface GscTotalsEvent {
  workspace_id: string;
  site_url: string;
  date: string;          // YYYY-MM-DD
  country: string;
  device: string;
  clicks: number;
  impressions: number;
  sum_position: number;
  ingested_at: string;
}

/**
 * GSC per-page daily totals — one row per (date, page), fetched with dimensions [date, page] so clicks
 * from anonymised queries are kept (the query-level cube drops them). See gsc_page_daily.datasource.
 */
export interface GscPageEvent {
  workspace_id: string;
  site_url: string;
  date: string;          // YYYY-MM-DD
  page: string;
  clicks: number;
  impressions: number;
  sum_position: number;
  ingested_at: string;
}

/**
 * GA4 traffic cube row — one per (date, page, device, country, channel, source, medium) per property.
 * Additive metrics sum across any slice; active_users/new_users are unique (use ga_breakdowns for exact).
 * See tinybird/datasources/ga_traffic_daily.datasource.
 */
export interface GaTrafficEvent {
  workspace_id: string;
  property_id: string;
  date: string;          // YYYY-MM-DD
  page: string;
  device: string;
  country: string;
  channel: string;
  source: string;
  medium: string;
  sessions: number;
  active_users: number;
  new_users: number;
  screen_page_views: number;
  engaged_sessions: number;
  user_engagement_duration: number;
  event_count: number;
  key_events: number;
  total_revenue: number;
  purchase_revenue: number;
  source_engine: string; // 'data_api' | 'bq_export'
  is_sampled: 0 | 1;
  ingested_at: string;   // YYYY-MM-DD HH:MM:SS
}

/** GA4 events cube row — event_name is a dimension (handles custom events). See ga_events_daily.datasource. */
export interface GaEventEvent {
  workspace_id: string;
  property_id: string;
  date: string;
  event_name: string;
  page: string;
  device: string;
  country: string;
  channel: string;
  source: string;
  medium: string;
  event_count: number;
  event_value: number;
  total_revenue: number;
  is_key_event: 0 | 1;
  source_engine: string;
  is_sampled: 0 | 1;
  ingested_at: string;
}

/** GA4 exact single-dimension breakdown row (incl. exact uniques). See ga_breakdowns_daily.datasource. */
export interface GaBreakdownEvent {
  workspace_id: string;
  property_id: string;
  date: string;
  dimension: string;     // total | page | source | medium | channel | country | device
  value: string;
  sessions: number;
  active_users: number;
  new_users: number;
  screen_page_views: number;
  engaged_sessions: number;
  user_engagement_duration: number;
  event_count: number;
  key_events: number;
  total_revenue: number;
  purchase_revenue: number;
  source_engine: string;
  is_sampled: 0 | 1;
  ingested_at: string;
}

/** Raw AI-traffic visit — one row per bot/human page hit. See ai_traffic_events.datasource. */
export interface AiTrafficEvent {
  workspace_id: string;
  integration_id: string;
  visited_at: string;     // YYYY-MM-DD HH:MM:SS (UTC)
  page_path: string;
  page_url: string;
  visitor_type: string;   // bot | human | unknown
  bot_platform: string;
  bot_name: string;
  bot_type: string;
  country: string;
  device_type: string;
  status_code: number;
  referrer: string;
  ip_hash: string;
  user_agent: string;
  response_time_ms: number;
  /** verified | spoofed | unknown for bots (see verify-bot.ts); '' for humans and prefetches. */
  bot_verification: string;
  ingested_at: string;    // YYYY-MM-DD HH:MM:SS
}

export type TinybirdDatasource =
  | 'events_executions' | 'events_mentions' | 'events_citations' | 'events_fanouts'
  | 'events_citation_mentions'
  | 'events_shopping_products' | 'events_shopping_merchants'
  | 'events_product_mentions' | 'dim_shopping_products'
  | 'gsc_facts' | 'gsc_facts_by_page' | 'gsc_totals_daily' | 'gsc_page_daily'
  // Which write of a re-synced GSC / GA4 day is current (src/lib/tinybird/commits.ts).
  | 'slice_commits'
  | 'bing_totals_daily' | 'bing_query_daily' | 'bing_page_daily'
  | 'ga_traffic_daily' | 'ga_events_daily' | 'ga_breakdowns_daily'
  | 'ai_traffic_events'
  // Site Health. The two large ones are the crawl facts; Postgres holds only the ledger.
  | 'audit_url_snapshots' | 'audit_issue_instances'
  // Perception: the weekly brand-focused prompt set, kept apart from visibility events.
  | 'perception_answers' | 'perception_statements' | 'perception_citations' | 'perception_verdicts' | 'perception_term_map'
  // SEO Research: GLOBAL public SEO snapshots (lib/seo-research/store.ts). No workspace data.
  | 'seo_keywords' | 'seo_rankings' | 'seo_domain_metrics' | 'seo_referring_domains' | 'seo_serps';

/** Format a Date as Tinybird DateTime "YYYY-MM-DD HH:MM:SS" in UTC. */
export function toTbDateTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
