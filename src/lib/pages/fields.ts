/**
 * Pages's fields, operators and quick filters: the one list the table, the filter builder and the
 * API all read. No server imports, so the browser can use it too. Every metric is read three ways,
 * each its own pipe field (see MetricDef), so a trend is the same metric read differently rather
 * than a separate kind of filter.
 */

import '@edition/page-metrics';
import { pageMetrics, pageSources } from './field-registry';

/** The sources every edition has: Orchly's own AI search data, Search Console and GA4. */
type CoreSource = 'ai' | 'gsc' | 'ga4';
/**
 * Sources added by paid features, by id. A feature declares its id by augmenting this interface and
 * registers the source and its metrics in field-registry, so Source stays a closed union.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface SourceExtensions {}
export type Source = CoreSource | (keyof SourceExtensions & string);
/** Which sources a workspace has: the core three always, an added one when its feature reports it. */
export type SourceFlags = Record<CoreSource, boolean> & Partial<Record<Source, boolean>>;

type MetricFormat = 'int' | 'decimal' | 'percent' | 'position' | 'currency' | 'score';

export interface SourceDef {
  id: Source;
  label: string;
}

/**
 * Read three ways, each its own field name in the pages pipe:
 *   value     `clicks`         the selected period
 *   change    `clicks_trend`   % change for counts (null when the previous was 0); the plain
 *                              difference for rates (points for CTR and engagement, places for position)
 *   previous  `clicks_prev`    the comparison period
 */
export interface MetricDef {
  key: string;
  label: string;
  /** Short column header. */
  short?: string;
  source: Source;
  format: MetricFormat;
  /** A rate: its change is a difference, not a %. */
  rate?: boolean;
  /** Lower is better (position, issues). Flips the colour of a change. */
  lowerIsBetter?: boolean;
  /** Shown as a column by default. */
  column?: boolean;
  /** A state of the page, not a count over the period: no previous value, no change. */
  snapshot?: boolean;
  help: string;
}

/** Column groups, left to right; registered sources follow. */
export const CORE_SOURCES: SourceDef[] = [
  { id: 'ai', label: 'AI search' },
  { id: 'gsc', label: 'Search Console' },
  { id: 'ga4', label: 'GA4' },
];

/** In table order: the groups left to right, the metrics within each. Registered metrics follow. */
export const CORE_METRICS: MetricDef[] = [
  { key: 'citations', label: 'AI citations', short: 'Citations', source: 'ai', format: 'int', column: true, help: 'Times AI answers to your tracked prompts cited this page.' },
  { key: 'ai_crawls', label: 'AI crawls', source: 'ai', format: 'int', column: true, help: 'Visits from AI crawlers and answer engines. Search-engine indexers such as Googlebot are not counted.' },
  { key: 'ai_visits', label: 'AI referrals', source: 'ai', format: 'int', column: true, help: 'People who reached the page from an AI answer.' },
  { key: 'prompts', label: 'Citing prompts', short: 'Prompts', source: 'ai', format: 'int', column: true, help: 'Distinct tracked prompts whose answers cited this page.' },
  { key: 'platforms', label: 'AI platforms', short: 'Platforms', source: 'ai', format: 'int', help: 'Distinct AI platforms that cited this page.' },

  { key: 'impressions', label: 'Impressions', short: 'Impr.', source: 'gsc', format: 'int', column: true, help: 'Times the page showed in Google results.' },
  { key: 'clicks', label: 'Clicks', source: 'gsc', format: 'int', column: true, help: 'Search Console clicks, from its per-page totals.' },
  { key: 'position', label: 'Position', short: 'Pos.', source: 'gsc', format: 'position', rate: true, lowerIsBetter: true, column: true, help: 'Average position, weighted by impressions. A negative change means the page moved up.' },
  { key: 'ctr', label: 'CTR', source: 'gsc', format: 'percent', rate: true, help: 'Clicks divided by impressions. Change is in percentage points.' },

  { key: 'sessions', label: 'Sessions', source: 'ga4', format: 'int', column: true, help: 'GA4 sessions on the page.' },
  { key: 'users', label: 'Users', source: 'ga4', format: 'int', column: true, help: 'GA4 active users on the page, added up per day: someone who returns on another day counts again, so this can run slightly above GA4\'s own figure for the range.' },
  { key: 'conversions', label: 'Conversions', short: 'Conv.', source: 'ga4', format: 'decimal', column: true, help: 'GA4 key events on the page.' },
  { key: 'engaged_sessions', label: 'Engaged sessions', short: 'Engaged', source: 'ga4', format: 'int', help: 'GA4 sessions that lasted 10s+, converted, or saw 2+ pages.' },
  { key: 'engagement_rate', label: 'Engagement rate', short: 'Eng. rate', source: 'ga4', format: 'percent', rate: true, help: 'Engaged sessions divided by sessions. Change is in percentage points.' },
  { key: 'views', label: 'Views', source: 'ga4', format: 'int', help: 'GA4 page views.' },
  { key: 'revenue', label: 'Revenue', source: 'ga4', format: 'currency', help: 'GA4 total revenue attributed to the page.' },
];

interface Catalog {
  version: string;
  metrics: readonly MetricDef[];
  byKey: Map<string, MetricDef>;
  sources: readonly SourceDef[];
}
let catalog: Catalog | null = null;

/** Core and registered fields, rebuilt only when a registry changes. */
function current(): Catalog {
  const version = `${pageMetrics.version()}:${pageSources.version()}`;
  if (catalog?.version === version) return catalog;
  const metrics = [...CORE_METRICS, ...pageMetrics.list()];
  catalog = { version, metrics, byKey: new Map(metrics.map((m) => [m.key, m])), sources: [...CORE_SOURCES, ...pageSources.list()] };
  return catalog;
}

/** Every metric the table, the filters and the API accept, in table order. */
export const allMetrics = (): readonly MetricDef[] => current().metrics;
export const metricDef = (key: string): MetricDef | undefined => current().byKey.get(key);
/** Column groups, left to right. */
export const allSources = (): readonly SourceDef[] => current().sources;
export const sourceLabel = (id: Source): string => current().sources.find((s) => s.id === id)?.label ?? id;

export type Mode = 'value' | 'trend' | 'prev';
export const MODE_LABEL: Record<Mode, string> = { value: 'Value', trend: 'Change', prev: 'Previous' };

export const fieldName = (metric: string, mode: Mode) => (mode === 'value' ? metric : `${metric}_${mode}`);

export function splitField(field: string): { metric: string; mode: Mode } | null {
  for (const mode of ['trend', 'prev'] as const) {
    const suffix = `_${mode}`;
    const base = field.slice(0, -suffix.length);
    if (field.endsWith(suffix) && metricDef(base) && !metricDef(base)!.snapshot) return { metric: base, mode };
  }
  return metricDef(field) ? { metric: field, mode: 'value' } : null;
}

// operators

export type NumericOp = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'between' | 'rising' | 'falling' | 'new' | 'lost';
export type TextOp = 'contains' | 'not_contains' | 'starts_with' | 'is' | 'is_not';

export const OP_LABEL: Record<NumericOp | TextOp, string> = {
  gt: 'is greater than', gte: 'is at least', lt: 'is less than', lte: 'is at most', eq: 'is exactly', neq: 'is not',
  between: 'is between', rising: 'is rising', falling: 'is falling', new: 'is new (was 0)', lost: 'is lost (now 0)',
  contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', is: 'is', is_not: 'is not',
};

/** Short form for a chip: "Clicks change ≤ −20%". */
export const OP_SYMBOL: Partial<Record<NumericOp, string>> = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', neq: '≠' };

/** Ops that take no value. */
export const VALUELESS: ReadonlySet<string> = new Set(['rising', 'falling', 'new', 'lost']);

/**
 * The conditions the filter builder offers, per way of reading a metric. Trimmed to the ones that
 * find something: a value is at least / at most / between / exactly (for "= 0"); a change is a drop
 * or a rise of at least some amount, or a page that is new (was 0) or lost (now 0).
 */
export function opsFor(mode: Mode): NumericOp[] {
  return mode === 'trend' ? ['lte', 'gte', 'lost', 'new'] : ['gte', 'lte', 'between', 'eq']
}

/** Everything the pipe accepts, which is more than the builder offers: agents and old links keep working. */
const ACCEPTED: Record<Mode, NumericOp[]> = {
  value: ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between'],
  prev: ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between'],
  trend: ['gt', 'gte', 'lt', 'lte', 'between', 'rising', 'falling', 'new', 'lost'],
}

/**
 * A condition in words, by what it means for this metric. On a change, "at most −20" reads as
 * "dropped by at least 20"; for position, where lower is better, a drop in the number is a rise in
 * the rankings, so it reads "improved".
 */
export function opLabel(op: NumericOp, metric: string, mode: Mode): string {
  if (mode === 'trend') {
    const better = metricDef(metric)?.lowerIsBetter
    if (op === 'lte') return better ? 'improved by at least' : 'dropped by at least'
    if (op === 'gte') return better ? 'worsened by at least' : 'grew by at least'
  }
  return OP_LABEL[op]
}

/** The condition as a sign, shown small beside its words. On a change, a drop or a rise reads as an arrow. */
export function opSign(op: NumericOp, metric: string, mode: Mode): string {
  if (mode === 'trend' && (op === 'lte' || op === 'gte')) {
    const down = op === 'lte'
    return metricDef(metric)?.lowerIsBetter ? (down ? '↑' : '↓') : (down ? '↓' : '↑')
  }
  return op === 'between' ? '↔' : OP_SYMBOL[op] ?? ''
}

// filters

/** Text fields filter the page itself. */
export const TEXT_FIELDS = {
  url: { label: 'URL', ops: ['contains', 'not_contains', 'starts_with', 'is'] as TextOp[] },
  folder: { label: 'Folder', ops: ['is', 'is_not'] as TextOp[] },
} as const;
type TextField = keyof typeof TEXT_FIELDS;

export type Filter =
  | { field: string; op: NumericOp; value?: number; value2?: number }
  | { field: TextField; op: TextOp; text: string };

export const isTextFilter = (f: Filter): f is Extract<Filter, { text: string }> => f.field === 'url' || f.field === 'folder';

/** Structural check for a filter from a URL or a request. Returns null for anything malformed. */
export function validFilter(raw: unknown): Filter | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  const field = String(f.field ?? '');
  const op = String(f.op ?? '');
  if (field === 'url' || field === 'folder') {
    const text = typeof f.text === 'string' ? f.text.slice(0, 300) : '';
    if (!(TEXT_FIELDS[field].ops as string[]).includes(op) || (!text && field === 'url')) return null;
    return { field, op: op as TextOp, text };
  }
  const split = splitField(field);
  if (!split || !(ACCEPTED[split.mode] as string[]).includes(op)) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const value = num(f.value);
  const value2 = num(f.value2);
  if (!VALUELESS.has(op) && value === undefined) return null;
  if (op === 'between' && value2 === undefined) return null;
  return { field, op: op as NumericOp, ...(value !== undefined ? { value } : {}), ...(value2 !== undefined ? { value2 } : {}) };
}

/** Filters survive in the URL as compact JSON, so a filtered view is a link. */
export const encodeFilters = (filters: Filter[]) => (filters.length ? JSON.stringify(filters) : '');
export function decodeFilters(s: string | null | undefined): Filter[] {
  if (!s) return [];
  try {
    const parsed = JSON.parse(s);
    return Array.isArray(parsed) ? parsed.map(validFilter).filter((f): f is Filter => !!f).slice(0, 20) : [];
  } catch {
    return [];
  }
}

// quick filters

/**
 * Shortcuts, not saved views: picking one adds its chips to the bar, where they are edited or closed
 * like any other. The floors ("previous ≥ 3") keep 1 → 0 from flooding a list, and are chips too.
 */
export const QUICK_FILTERS: { id: string; label: string; description: string; filters: Filter[]; sort?: { field: string; order: 'asc' | 'desc' } }[] = [
  {
    id: 'losing-citations', label: 'Losing AI citations', description: 'Cited at least 3 times before, down 20% or more.',
    filters: [{ field: 'citations_trend', op: 'lte', value: -20 }, { field: 'citations_prev', op: 'gte', value: 3 }],
    sort: { field: 'citations_trend', order: 'asc' },
  },
  {
    id: 'losing-clicks', label: 'Losing clicks', description: 'At least 20 clicks before, down 20% or more.',
    filters: [{ field: 'clicks_trend', op: 'lte', value: -20 }, { field: 'clicks_prev', op: 'gte', value: 20 }],
    sort: { field: 'clicks_trend', order: 'asc' },
  },
  {
    id: 'almost-page-one', label: 'Almost page one', description: 'Average position 4 to 15 with real impressions.',
    filters: [{ field: 'position', op: 'between', value: 4, value2: 15 }, { field: 'impressions', op: 'gte', value: 100 }],
    sort: { field: 'impressions', order: 'desc' },
  },
  {
    id: 'traffic-no-ai', label: 'Traffic, no AI', description: 'Google sends clicks, AI answers never cite it.',
    filters: [{ field: 'clicks', op: 'gte', value: 50 }, { field: 'citations', op: 'eq', value: 0 }],
    sort: { field: 'clicks', order: 'desc' },
  },
  {
    id: 'crawled-not-cited', label: 'Crawled, never cited', description: 'AI bots read it and still do not quote it.',
    filters: [{ field: 'ai_crawls', op: 'gte', value: 20 }, { field: 'citations', op: 'eq', value: 0 }],
    sort: { field: 'ai_crawls', order: 'desc' },
  },
  {
    id: 'went-dark', label: 'Went dark', description: 'Showed in Google last period, nowhere now.',
    filters: [{ field: 'impressions_trend', op: 'lost' }],
    sort: { field: 'impressions_prev', order: 'desc' },
  },
];

// sorting

export function validSort(field: string | null | undefined): string | null {
  if (!field) return null;
  if (field === 'path' || field === 'folder') return field;
  return splitField(field) ? field : null;
}

// rows

/** One page as the API returns it: every metric's value, previous and change. */
export interface PageRow {
  path: string;
  folder: string;
  values: Record<string, number | null>;
}

export interface PagesResponse {
  rows: PageRow[];
  total: number;
  period: { date_from: string; date_to: string; prev_date_from: string; prev_date_to: string };
  host: string | null;
  sources: SourceFlags;
}
