/**
 * What a provider can fill a column with, declared in code: a metric needs a resolver that can fetch
 * it, so a hand-inserted row could describe nothing resolvable, and a pull request is the right
 * friction for something that spends money. Metrics name what they produce and need; several share a
 * `resolver`, so Search volume and Difficulty cost one request between them.
 */

/**
 * A field a metric needs from the row.
 *
 * NOT one per metric. Keyword tools take a keyword and analytics takes a URL, but an email finder
 * (Hunter, Snov.io) takes a domain AND a first name AND a last name, and a metric that could only
 * declare one input could never express that. The single-subject version of this file would have
 * forced the second kind of provider to be special-cased, which is the failure this whole design
 * exists to avoid, so it is general from the start.
 */
export type MetricSubject = 'keyword' | 'url' | 'domain' | 'email' | 'first_name' | 'last_name' | 'company';

export interface MetricInput {
  kind: MetricSubject;
  /** Shown in the mapping row: "Take the {label} from ___". */
  label: string;
  /** A metric can work without it (a last name sharpens an email lookup but is not required). */
  optional?: boolean;
}

/**
 * How the value should read. These are display options on the column's TYPE, not per-metric
 * components: a number column somebody made by hand can be set to `score` and get the same gauge.
 * A renderer that only works when a provider filled the column is a provider feature wearing a
 * column's clothes, and the next provider that wants a gauge copies it.
 */
type MetricDisplay = 'plain' | 'compact' | 'currency' | 'percent' | 'score';

/** Params a metric needs beyond its subject. Resolved per workspace when set to 'auto'. */
type MetricParam = 'market';

export type ProviderKey = 'dataforseo' | 'gsc' | 'ga4';

export interface ProviderDef {
  key: ProviderKey;
  label: string;
  /** One line, shown under the provider in the picker. */
  blurb: string;
}

export const PROVIDERS: ProviderDef[] = [
  { key: 'dataforseo', label: 'Search data', blurb: 'Keyword demand, difficulty and cost, from live search data.' },
];

export interface MetricDef {
  /** Stable, stored in the column config. Namespaced by provider, then subject, then name. */
  key: string;
  provider: ProviderKey;
  label: string;
  /** One line for the picker. Says what the number MEANS, not where it came from. */
  hint: string;
  /** Everything it reads from the row, in the order the mapping UI should ask for it. */
  inputs: MetricInput[];
  /** The column type this metric fills. The picker creates the column with it. */
  valueType: 'number' | 'text' | 'date';
  display: MetricDisplay;
  /**
   * Which resolver produces it. Metrics sharing a resolver are fetched in ONE call and written
   * together, so this string is the batching boundary.
   *
   * The batch ceiling lives on the resolver, not here: two metrics from one endpoint cannot
   * disagree about how many subjects that endpoint takes, and duplicating it would let them.
   */
  resolver: string;
  /** How long a value stays true. Drives the stale count and the "refresh stale only" scope. */
  ttlDays: number;
  params?: MetricParam[];
}

/**
 * v1: the five things one DataForSEO keyword lookup returns.
 *
 * All five share `dfs.keyword_overview`, which takes up to 700 keywords per request and returns all
 * of these for every one of them. Adding all five to a grid therefore costs exactly what
 * adding one costs. That is not a happy accident; it is why the runner groups by resolver.
 *
 * Domain metrics (referring domains, domain rank) come next, as a second resolver over
 * backlinks/summary. They are absent rather than stubbed because that endpoint takes one target per
 * task, so listing them here with the keyword batch ceiling would describe something untrue.
 */
/** Shared, so five metrics cannot drift into five slightly different spellings of one field. */
const KEYWORD_INPUT: MetricInput = { kind: 'keyword', label: 'keyword' };

export const METRICS: MetricDef[] = [
  {
    key: 'dfs.keyword.search_volume',
    provider: 'dataforseo',
    label: 'Search volume',
    hint: 'Average searches a month for this keyword',
    inputs: [KEYWORD_INPUT],
    valueType: 'number',
    display: 'compact',
    resolver: 'dfs.keyword_overview',
    ttlDays: 30,
    params: ['market'],
  },
  {
    key: 'dfs.keyword.difficulty',
    provider: 'dataforseo',
    label: 'Keyword difficulty',
    hint: 'How hard the top 10 is to reach, 0 to 100',
    inputs: [KEYWORD_INPUT],
    valueType: 'number',
    display: 'score',
    resolver: 'dfs.keyword_overview',
    ttlDays: 30,
    params: ['market'],
  },
  {
    key: 'dfs.keyword.cpc',
    provider: 'dataforseo',
    label: 'Cost per click',
    hint: 'What advertisers pay per click, in USD',
    inputs: [KEYWORD_INPUT],
    valueType: 'number',
    display: 'currency',
    resolver: 'dfs.keyword_overview',
    ttlDays: 30,
    params: ['market'],
  },
  {
    key: 'dfs.keyword.competition',
    provider: 'dataforseo',
    label: 'Ad competition',
    hint: 'How contested the keyword is with advertisers',
    inputs: [KEYWORD_INPUT],
    valueType: 'number',
    display: 'percent',
    resolver: 'dfs.keyword_overview',
    ttlDays: 30,
    params: ['market'],
  },
  {
    key: 'dfs.keyword.intent',
    provider: 'dataforseo',
    label: 'Search intent',
    hint: 'What the searcher is trying to do: learn, compare, buy',
    inputs: [KEYWORD_INPUT],
    valueType: 'text',
    display: 'plain',
    resolver: 'dfs.keyword_overview',
    ttlDays: 30,
    params: ['market'],
  },
];

const BY_KEY = new Map(METRICS.map((m) => [m.key, m]));

export const metricFor = (key: string | null | undefined): MetricDef | null =>
  (key ? BY_KEY.get(key) ?? null : null);

export const metricsOf = (provider: ProviderKey): MetricDef[] =>
  METRICS.filter((m) => m.provider === provider);

/**
 * One field as it will be LOOKED UP, which is not always what the row says.
 *
 * Two rows reading "Invoice Software" and "invoice software" are one lookup, and treating them as
 * two would pay twice for one answer and cache it under two keys. The row keeps what the user
 * typed; only the lookup and the provenance record the normalized form, so the cell can still say
 * exactly what was asked for.
 */
export function normalizeField(kind: MetricSubject, raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;

  switch (kind) {
    case 'keyword':
    case 'company':
      return s.toLowerCase().replace(/\s+/g, ' ');
    case 'domain':
      return s.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].split('?')[0].toLowerCase();
    case 'email':
      return s.toLowerCase();
    case 'first_name':
    case 'last_name':
      return s.toLowerCase().replace(/\s+/g, ' ');
    case 'url':
      // Case and the query string are meaningful in a URL; only surrounding space is not.
      return s;
  }
}

/**
 * The canonical identity of one lookup, built from its resolved fields.
 *
 * This is what the runner dedupes on and what the cache is keyed by, so it has to be stable: sorted
 * by field name, so the same values always produce the same key whatever order they were read in.
 * A single-field metric collapses to just the value, which keeps keyword cache keys readable.
 */
export function subjectKey(values: Record<string, string>): string {
  const entries = Object.entries(values).filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return '';
  if (entries.length === 1) return entries[0][1];
  return entries.map(([k, v]) => `${k}=${v}`).join('|');
}

/**
 * Which column types can hold each kind of input. ONE authority.
 *
 * It lived in two places for an afternoon (the server's validateSource and the drawer's picker) and
 * that is exactly one place too many: the drawer would offer a column the server then refused, and
 * the user would be told their own choice was invalid with no way to see why. Both import this.
 *
 * Kept here rather than in properties.ts because the drawer is a client component and must not pull
 * in the server's schema module to draw a select.
 */
export const SUBJECT_TYPES: Record<MetricSubject, string[]> = {
  keyword: ['text'],
  url: ['url', 'text'],
  domain: ['url', 'text'],
  email: ['email', 'text'],
  first_name: ['text'],
  last_name: ['text'],
  company: ['text'],
};
