/**
 * Header tooltip copy for the organic tables, in one place because the same metrics
 * (clicks, impressions, sessions…) repeat across the GSC, Bing, GA4 and combined tables
 * and their meaning must not drift between them.
 *
 * Shape matches DataTable's `meta.info`: a string, or { body, formula }.
 */

type Info = string | { body: string; formula?: string }

/** Dimension (first) columns, keyed the way the tables key their DIM_LABEL maps. */
export const DIM_INFO: Record<string, Info> = {
  query: 'The search term people typed before seeing your site. Click one to filter the rest of the page to it.',
  page: 'The page that appeared in search results, shown as a path. Click one to filter the rest of the page to it.',
  country: 'The country the searcher was in, as reported by the search engine.',
  device: 'The kind of device used: desktop, mobile or tablet.',
  source: 'Where the visit came from, such as google, bing or a referring site.',
  medium: 'How the visit arrived, such as organic, referral, cpc or email.',
  channel: 'The default channel group Google Analytics assigned to the visit, such as Organic Search or Direct.',
  cluster: 'A group of related keywords you defined in Settings, so a topic can be judged as a whole rather than keyword by keyword.',
  group: 'A group of pages matched by path rules you defined in Settings, such as blog or docs.',
  event: 'The Google Analytics event name. Events marked as conversions are labelled in the Type column.',
}

/** Search Console / Bing metrics. */
export const SEARCH_INFO: Record<string, Info> = {
  clicks: 'How many times someone clicked through to your site from search results in the selected period.',
  impressions: 'How many times a link to your site appeared in search results, whether or not it was clicked.',
  ctr: {
    body: 'Share of impressions that turned into a click. Low CTR at a good position usually means the title and description are not pulling their weight.',
    formula: '(Clicks / Impressions) × 100',
  },
  position: {
    body: 'Average ranking position across all impressions in the period. Lower is better, and position 1 is the top result.',
    formula: 'Average of the positions recorded for every impression',
  },
}

/** GA4 metrics. */
export const GA_INFO: Record<string, Info> = {
  sessions: 'Visits to your site in the selected period. One person browsing several pages in one go counts as a single session.',
  users: 'Distinct people who visited, counted once each no matter how many sessions they had.',
  views: 'Page views, counting every page load including repeat views within the same session.',
  conversions: 'Completions of the events you marked as key events in Google Analytics, such as a signup or a purchase.',
  revenue: 'Revenue Google Analytics attributed to these visits, in your property currency.',
  event_count: 'How many times this event fired in the selected period.',
  is_key_event: 'Whether Google Analytics treats this event as a key event, which is what we count as a conversion.',
}

/** Every metric key both suites use, for tables that mix them. */
export const METRIC_INFO: Record<string, Info> = { ...SEARCH_INFO, ...GA_INFO }
