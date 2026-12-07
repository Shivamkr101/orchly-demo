/**
 * The one envelope every read tool returns, so the model learns one reading habit: `summary` for the
 * headline, `movers` for its cause, `rows` for detail, `truncated` for what it is not shown. Ad-hoc
 * keys per tool make the model re-derive totals from whatever rows it got, and an unmarked row cap is
 * how it sums 50 rows of 4,000 and reports the total as fact.
 */
import { summarize, topMovers, type MetricInput, type MoverOptions, type Row, toSpec } from './compare';
import { utcDay } from '@/lib/dates/utc';

export interface ShapeInput<T extends Row> {
  rows: T[];
  /** Metrics to total in code. Omit only when the rows carry nothing summable. */
  metrics?: MetricInput[];
  /** Extra summary fields, merged over the computed ones (a scalar the pipe already returned). */
  summary?: Row;
  /** Compute movers from the FULL row set, before the cap is applied. */
  moversBy?: MoverOptions;
  /** Already-computed movers, when the tool built them itself. */
  movers?: { gained: T[]; lost: T[] };
  /** Domain fields carried alongside the envelope (metric, site_url, period, brand_id). */
  meta?: Row;
  /** One line of guidance for the model, when the data alone would mislead. */
  note?: string;
}

export interface ShapeOptions {
  /** Rows handed to the model. Everything above this is counted, not shown. */
  maxRows?: number;
  /** Total the rows were drawn from, when the caller knows the source was itself capped. */
  totalRows?: number;
  /**
   * The rows are a time series, oldest first. Past the cap a series is rolled up to weeks, then
   * months, so the model still sees the whole window; cutting it kept the OLDEST days and dropped
   * the recent ones (a 365-day trend ended in April). Without metrics to roll up, the latest rows
   * are kept instead.
   */
  series?: { key: string; metrics?: MetricInput[] };
}

export interface Shaped<T extends Row> extends Row {
  summary: Row;
  movers?: { gained: T[]; lost: T[] };
  rows: T[];
  truncated?: { shown: number; total: number; note: string };
  note?: string;
}

const DEFAULT_MAX_ROWS = 50;

/**
 * Every row a read produced, kept on the envelope out of JSON's sight. When the rows shown are a
 * slice, the tool adapter saves these as a result (core/large-results.ts) instead of losing them.
 */
export const ALL_ROWS = Symbol('allRows');

function keepAll<T extends Row>(env: Shaped<T>, all: T[]): Shaped<T> {
  if (all.length > env.rows.length) Object.defineProperty(env, ALL_ROWS, { value: all, enumerable: false });
  return env;
}

/**
 * Build the envelope: summary computed in code, movers taken over every row, rows capped last.
 *
 * Order matters. Summarising and ranking movers BEFORE the cap is the whole reason the model can
 * trust the headline while only reading a slice of the detail.
 */
export function shapeForModel<T extends Row>(payload: ShapeInput<T>, opts: ShapeOptions = {}): Shaped<T> {
  const maxRows = opts.maxRows ?? DEFAULT_MAX_ROWS;
  if (opts.series && (payload.rows?.length ?? 0) > maxRows) return shapeSeries(payload, opts.series, maxRows);
  const all = payload.rows ?? [];

  const computed = payload.metrics?.length ? summarize(all, { metrics: payload.metrics }) : { rows: all.length };

  // Rank/position metrics read backwards; say so once here rather than hoping the model infers it
  // from a column name, which is exactly the kind of guess that turns an improvement into a drop.
  const inverted = (payload.metrics ?? []).map(toSpec).filter((s) => s.lowerIsBetter).map((s) => s.field);

  const summary: Row = {
    ...computed,
    ...(inverted.length ? { lower_is_better: inverted } : {}),
    ...(payload.summary ?? {}),
  };

  const movers = payload.movers ?? (payload.moversBy ? topMovers(all, payload.moversBy) : undefined);

  const total = opts.totalRows ?? all.length;
  const shown = Math.min(all.length, maxRows);

  const env: Shaped<T> = {
    ...(payload.meta ?? {}),
    summary,
    ...(movers ? { movers } : {}),
    rows: all.slice(0, maxRows),
  };

  if (total > shown) {
    env.truncated = {
      shown,
      total,
      note:
        `Showing ${shown} of ${total} rows. ` +
        (movers ? `movers are ranked over all ${all.length} rows read. ` : '') +
        'Do not add up the shown rows as a total; quote the summary.',
    };
  }
  if (payload.note) env.note = payload.note;

  return keepAll(env, all);
}

const weekOf = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return utcDay(d);
};
const monthOf = (day: string): string => `${day.slice(0, 7)}-01`;

/** A series too long for the cap, rolled up (or, with nothing to roll up, its latest rows). */
function shapeSeries<T extends Row>(payload: ShapeInput<T>, series: { key: string; metrics?: MetricInput[] }, maxRows: number): Shaped<T> {
  const all = payload.rows;
  const metrics = series.metrics ?? payload.metrics;
  if (!metrics?.length) {
    const shaped = shapeForModel({ ...payload, rows: all.slice(-maxRows) }, { maxRows, totalRows: all.length });
    if (shaped.truncated) shaped.truncated.note = `Showing the latest ${maxRows} of ${all.length} points. Ask for a shorter window to see earlier ones.`;
    return shaped;
  }
  const specs = metrics.map(toSpec);
  const rollUp = (bucketOf: (day: string) => string): Row[] => {
    const groups = new Map<string, T[]>();
    for (const r of all) {
      const b = bucketOf(String(r[series.key] ?? '').slice(0, 10));
      groups.set(b, [...(groups.get(b) ?? []), r]);
    }
    return [...groups].map(([bucket, rows]) => {
      const totals = summarize(rows, { metrics });
      const out: Row = { [series.key]: bucket, days: rows.length };
      for (const s of specs) out[s.field] = totals[s.field];
      return out;
    });
  };
  let granularity = 'week';
  let rows = rollUp(weekOf);
  if (rows.length > maxRows) {
    granularity = 'month';
    rows = rollUp(monthOf);
  }
  const shaped = shapeForModel({ ...payload, rows: rows as T[] }, { maxRows });
  // The daily rows themselves are saved for SQL when the adapter can (core/large-results.ts).
  Object.defineProperty(shaped, ALL_ROWS, { value: all, enumerable: false });
  shaped.granularity = granularity;
  shaped.note = [payload.note, `${all.length} daily points rolled up to ${rows.length} ${granularity}s so the whole window fits; ${series.key} is the start of each ${granularity}.`]
    .filter(Boolean)
    .join(' ');
  return shaped;
}
