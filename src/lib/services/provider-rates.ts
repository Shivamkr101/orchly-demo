/**
 * What a non-LLM vendor call costs, per billable unit, in USD. Mostly null on purpose: these vendors
 * bill a quota or invoice and responses say nothing about money, so volume is recorded exactly and
 * the rate stays null (`cost_source: 'unknown'`, a visible gap) until an invoice confirms one. A
 * guessed rate would look measured and silently poison every total built on it.
 */

export interface ProviderRate {
  usdPerUnit: number | null;
  unitKind: string;
  /** How the figure was arrived at. Anything not 'invoice' is not yet trustworthy. */
  basis: 'invoice' | 'list-price' | 'unknown';
  note?: string;
}

export type MeteredVendor = 'context-dev' | 'firecrawl' | 'dataforseo' | 'brightdata' | 'snov';

/**
 * Keyed by `vendor:unitKind`, because one vendor bills several different things at different rates
 * (a search and a scrape are not the same unit). Rates are per ONE unit. To fill one in, divide a month's invoice by that month's
 * units (sum(units) from usage_events by vendor, unit_kind); past rows can then be priced with one
 * UPDATE, because the units were never lost.
 */
const PROVIDER_RATES: Record<string, ProviderRate> = {
  /*
   * Context.dev bills a plan quota of credits, not dollars per call, so the USD rate stays null until
   * an invoice divides into the volume. Every response reports the credits it consumed, and the client records exactly that as `units`:
   *
   *   scrape      1 credit, 0 when the target was bot-walled, 1 for a 404
   *   screenshot  1 credit (a scrape with the screenshot output)
   *   search      1 credit per 10 results returned, rounded up
   *   map         1 credit
   *   styleguide  10 credits
   *
   * So one unit is one Context.dev credit for every kind, and the kinds only say where it went.
   */
  'context-dev:scrape':     { usdPerUnit: null, unitKind: 'scrape',     basis: 'unknown',
    note: 'Units are Context.dev credits as reported by the response (1 per page).' },
  'context-dev:screenshot': { usdPerUnit: null, unitKind: 'screenshot', basis: 'unknown',
    note: 'Units are Context.dev credits (1 per screenshot).' },
  'context-dev:search':     { usdPerUnit: null, unitKind: 'search',     basis: 'unknown',
    note: 'Units are Context.dev credits (1 per 10 results).' },
  'context-dev:map':        { usdPerUnit: null, unitKind: 'map',        basis: 'unknown',
    note: 'Units are Context.dev credits (1 per call).' },
  'context-dev:styleguide': { usdPerUnit: null, unitKind: 'styleguide', basis: 'unknown',
    note: 'Units are Context.dev credits (10 per call).' },

  // Firecrawl bills credits; units are what the response reports, else 1 per call.
  'firecrawl:scrape':     { usdPerUnit: null, unitKind: 'scrape',     basis: 'unknown', note: 'Units are Firecrawl credits.' },
  'firecrawl:screenshot': { usdPerUnit: null, unitKind: 'screenshot', basis: 'unknown', note: 'Units are Firecrawl credits.' },
  'firecrawl:search':     { usdPerUnit: null, unitKind: 'search',     basis: 'unknown', note: 'Units are Firecrawl credits.' },
  'firecrawl:map':        { usdPerUnit: null, unitKind: 'map',        basis: 'unknown', note: 'Units are Firecrawl credits.' },
  'firecrawl:styleguide': { usdPerUnit: null, unitKind: 'styleguide', basis: 'unknown', note: 'Units are Firecrawl credits.' },

  'dataforseo:request':   { usdPerUnit: null, unitKind: 'request',    basis: 'unknown',
    note: 'Only uncached requests reach the vendor; lib/dataforseo/cache.ts serves the rest free.' },

  'brightdata:scrape':    { usdPerUnit: null, unitKind: 'scrape',     basis: 'unknown',
    note: 'AI-platform scrapes for prompt tracking. Highest-volume unmeasured line in the platform.' },

  'brightdata:unlocker':  { usdPerUnit: null, unitKind: 'unlocker',   basis: 'unknown',
    note: 'Web Unlocker page reads for web data (1 per request).' },
  'brightdata:serp':      { usdPerUnit: null, unitKind: 'serp',       basis: 'unknown',
    note: 'SERP API searches for web data (1 per request).' },

  'snov:credit':          { usdPerUnit: null, unitKind: 'provider_credit', basis: 'unknown',
    note: 'Snov bills its own credits; lib/outreach/contacts/snov.ts already counts them exactly.' },
};

/** The rate for a vendor/unit pair, or null when we have not established one yet. */
export function providerRate(vendor: MeteredVendor, unitKind: string): ProviderRate | null {
  return PROVIDER_RATES[`${vendor}:${unitKind}`] ?? null;
}

/**
 * Cost for a call, and how much to trust it.
 *
 * Returns `unknown` rather than zero when there is no rate. Zero would be a lie that sums silently;
 * unknown shows up in `workspace_ai_spend.unpriced_calls` and asks to be fixed.
 */
export function priceProviderCall(
  vendor: MeteredVendor,
  unitKind: string,
  units: number,
): { costUsd: number | null; source: 'fixed' | 'unknown' } {
  const rate = providerRate(vendor, unitKind);
  if (!rate || rate.usdPerUnit == null) return { costUsd: null, source: 'unknown' };
  return { costUsd: rate.usdPerUnit * units, source: 'fixed' };
}
