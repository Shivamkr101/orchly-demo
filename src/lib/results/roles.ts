/**
 * The metric contract: the role of every column Orchly's reads return, by name.
 * Orchly's most asked-about numbers are ratios (CTR, average position, visibility, share of voice)
 * and the classic wrong answer is averaging them across rows. The SQL guard (guard.ts) refuses that
 * using these roles and says how to compute the number instead. A column this catalog does not know
 * gets a role from its values: text is a dimension, numbers are a plain `value`.
 */
import type { ColumnRole, ColumnType, ResultColumn } from './types';

type Known = { role: ColumnRole; formula?: string; lowerIsBetter?: boolean; untrusted?: boolean };

const MEASURES = [
  'clicks', 'impressions', 'mentions', 'brand_mentions', 'total_mentions', 'mentioned', 'total', 'citations',
  'executions', 'bot_visits', 'human_visits', 'total_visits', 'spoofed_visits', 'visits', 'sessions',
  'engaged_sessions', 'conversions', 'key_events', 'revenue', 'purchase_revenue', 'event_count', 'pageviews',
  'screen_page_views', 'responses', 'appearances', 'wins', 'count',
];

const RATIOS: Record<string, Known> = {
  ctr: { role: 'ratio', formula: 'SUM(clicks) / NULLIF(SUM(impressions), 0)' },
  position: { role: 'ratio', formula: 'SUM(position * impressions) / NULLIF(SUM(impressions), 0)', lowerIsBetter: true },
  avg_position: { role: 'ratio', formula: 'SUM(avg_position * impressions) / NULLIF(SUM(impressions), 0)', lowerIsBetter: true },
  visibility: { role: 'ratio', formula: 'SUM(mentioned) / NULLIF(SUM(total), 0)' },
  share_of_voice: { role: 'ratio', formula: '100.0 * SUM(brand_mentions) / NULLIF(SUM(total_mentions), 0)' },
  engagement_rate: { role: 'ratio', formula: 'SUM(engaged_sessions) / NULLIF(SUM(sessions), 0)' },
  bounce_rate: { role: 'ratio', formula: '1 - SUM(engaged_sessions) / NULLIF(SUM(sessions), 0)' },
  conversion_rate: { role: 'ratio', formula: 'SUM(conversions) / NULLIF(SUM(sessions), 0)' },
  win_rate: { role: 'ratio', formula: 'SUM(wins) / NULLIF(SUM(appearances), 0)' },
  citation_rate: { role: 'ratio', formula: 'SUM(citations) / NULLIF(SUM(executions), 0)' },
};

const NON_ADDITIVE = [
  'users', 'active_users', 'total_users', 'new_users', 'unique_pages', 'unique_visitors', 'unique_prompts',
  'unique_domains', 'sentiment', 'sentiment_score', 'score', 'rank', 'avg_rank', 'average_session_duration',
  'avg_engagement_time', 'pages_per_session', 'health_score',
];

const TEXT = ['response_text', 'answer', 'snippet', 'title', 'meta_description', 'body', 'content', 'text', 'reason'];
const TIME = ['date', 'day', 'bucket', 'week', 'month', 'created_at', 'updated_at', 'event_time', 'last_seen', 'first_seen'];

const CATALOG = new Map<string, Known>([
  ...MEASURES.map((n) => [n, { role: 'measure' }] as const),
  ...Object.entries(RATIOS),
  ...NON_ADDITIVE.map((n) => [n, { role: 'non_additive' }] as const),
  ...TEXT.map((n) => [n, { role: 'text', untrusted: true }] as const),
]);

/**
 * A known column's role. Comparison columns follow their base: the change of a measure adds up
 * (the sum of changes is the change of the sum), anything else about a change does not.
 */
export function knownRole(name: string): Known | null {
  const n = name.toLowerCase();
  const direct = CATALOG.get(n);
  if (direct) return direct;
  const base = n.replace(/_(prev|previous)$/, '');
  if (base !== n) return CATALOG.get(base) ?? null;
  if (n.endsWith('_pct')) return { role: 'non_additive' };
  const changed = n.match(/^(.*)_(change|delta)$/);
  if (changed) return CATALOG.get(changed[1])?.role === 'measure' ? { role: 'measure' } : { role: 'non_additive' };
  if (TIME.includes(n)) return { role: 'time' };
  if (n === 'id' || n.endsWith('_id')) return { role: 'id' };
  return null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;

function typeOf(values: unknown[]): ColumnType {
  let seen: ColumnType | null = null;
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    const t: ColumnType = typeof v === 'boolean' ? 'boolean'
      : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number')
      : typeof v === 'object' ? 'json'
      : DAY.test(String(v)) || STAMP.test(String(v)) ? 'timestamp'
      : 'string';
    if (!seen) seen = t;
    else if (seen !== t) {
      if ((seen === 'integer' && t === 'number') || (seen === 'number' && t === 'integer')) seen = 'number';
      else return 'string';
    }
  }
  return seen ?? 'string';
}

/** The columns of a set of rows, with roles: the catalog's where it knows the name, else from the values. */
export function inferColumns(rows: Array<Record<string, unknown>>): ResultColumn[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(0, 1_000)) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); names.push(k); }
  const sample = rows.length > 5_000 ? rows.filter((_, i) => i % Math.ceil(rows.length / 5_000) === 0) : rows;
  return names.map((name) => {
    const values = sample.map((r) => r[name]);
    const type = typeOf(values);
    const known = knownRole(name);
    const role: ColumnRole = known?.role
      ?? (type === 'timestamp' ? 'time' : type === 'number' || type === 'integer' ? 'value' : type === 'json' ? 'text' : 'dimension');
    const col: ResultColumn = { name, type, role };
    if (known?.formula) col.formula = known.formula;
    if (known?.lowerIsBetter) col.lowerIsBetter = true;
    if (known?.untrusted) col.untrusted = true;
    if (type === 'timestamp' && values.every((v) => v == null || v === '' || DAY.test(String(v)))) col.dateOnly = true;
    return col;
  });
}
