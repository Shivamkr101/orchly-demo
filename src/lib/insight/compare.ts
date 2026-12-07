/**
 * Period-over-period arithmetic in code, so the model never subtracts columns over raw rows (slowly,
 * at token cost, and sometimes wrong). Pure functions, no Tinybird, Supabase or dates, which keeps
 * them testable and lets one implementation serve AI-visibility, GSC, rank and audit rows alike.
 */

export type Row = Record<string, unknown>;

export interface MetricSpec {
  /** Column holding the current-period value. */
  field: string;
  /** Column holding the previous-period value. Defaults to `${field}_prev`, which is what the pipes emit. */
  prevField?: string;
  /**
   * Rank and position metrics improve as they FALL. `_change` stays a plain (current - previous)
   * so it never lies about the number; this flag only tells topMovers which direction is good and
   * is echoed into the envelope so the model reads a negative change as progress.
   */
  lowerIsBetter?: boolean;
  /** How summarize() rolls the metric across rows. Sums are the default; ranks and rates want 'avg'. */
  agg?: 'sum' | 'avg';
  /** Weight column for a weighted average (e.g. impressions when averaging position). */
  weightField?: string;
}

export type MetricInput = string | MetricSpec;

/** Normalise the shorthand: 'mentions' means { field: 'mentions', prevField: 'mentions_prev' }. */
export function toSpec(m: MetricInput): Required<Pick<MetricSpec, 'field' | 'prevField' | 'agg'>> & MetricSpec {
  const s: MetricSpec = typeof m === 'string' ? { field: m } : m;
  return { ...s, field: s.field, prevField: s.prevField ?? `${s.field}_prev`, agg: s.agg ?? 'sum' };
}

/**
 * Coerce a cell to a number, or null when it is not one.
 *
 * Tinybird returns most numerics as JSON numbers but nullable aggregates come back as null, and
 * Postgres numerics arrive as strings. Treating either as 0 would invent a delta out of missing
 * data, which is worse than saying nothing.
 */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const round = (n: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

/** Percent change, or null when there is no baseline to divide by (a first appearance has no %). */
export function pctChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return round((100 * (current - previous)) / Math.abs(previous), 1);
}

export interface DeltaOptions<T extends Row = Row> {
  /** Identity column. Required only when joining against `prevRows`. */
  key?: string;
  metrics: MetricInput[];
  /**
   * Previous-period rows to join on `key`, for the pipes that have no `_prev` twins and must be
   * queried twice (citations_by_domain is the one that matters). A key missing from this set means
   * the thing did not exist last period, so its previous value is 0, not unknown.
   */
  prevRows?: T[];
}

/**
 * Add `{metric}_change` (current - previous) and `{metric}_pct` to every row.
 *
 * Two sources of the previous value, in priority order: the row's own `_prev` twin when the pipe
 * computed one, else the matching row in `prevRows`. Both are left alone if neither exists, so a
 * pipe without a comparison window degrades to nulls rather than fake zeros.
 */
export function withDeltas<T extends Row>(rows: T[], opts: DeltaOptions<T>): (T & Row)[] {
  const specs = opts.metrics.map(toSpec);

  const prevIndex = new Map<string, T>();
  if (opts.prevRows && opts.key) {
    for (const r of opts.prevRows) prevIndex.set(String(r[opts.key] ?? ''), r);
  }

  return rows.map((row) => {
    const out: Row = { ...row };
    const prevRow = opts.key ? prevIndex.get(String(row[opts.key] ?? '')) : undefined;

    for (const s of specs) {
      const cur = num(row[s.field]);
      // The pipe's own twin wins: it was computed over the same scan, so it can never disagree
      // with the current value about which rows were in scope.
      let prev = num(row[s.prevField]);
      if (prev === null && opts.prevRows && opts.key) {
        prev = prevRow ? num(prevRow[s.prevField] ?? prevRow[s.field]) : 0;
      }
      if (cur === null && prev === null) {
        out[`${s.field}_change`] = null;
        out[`${s.field}_pct`] = null;
        continue;
      }
      const c = cur ?? 0;
      out[`${s.field}_change`] = prev === null ? null : round(c - prev, 2);
      out[`${s.field}_pct`] = pctChange(c, prev);
      // Materialise the joined baseline so the model can see what it is being compared against.
      if (row[s.prevField] === undefined && prev !== null) out[s.prevField] = prev;
    }
    return out as T & Row;
  });
}

export interface MoverOptions {
  /** Identity column, echoed on each mover so the model can name what moved. */
  key: string;
  metric: string;
  /** How many each way. Small on purpose: movers are the headline, not the data. */
  limit?: number;
  /** Column carrying the delta. Defaults to what withDeltas writes. */
  changeField?: string;
  /** Rank/position: a fall is a gain. */
  lowerIsBetter?: boolean;
}

/**
 * The biggest absolute movers in both directions.
 *
 * Absolute, not percentage: a keyword that went from 1 to 2 clicks moved 100% and means nothing,
 * while one that lost 400 clicks means everything. Percentage still travels on each row for the
 * model to quote; it just does not decide the ranking.
 */
export function topMovers<T extends Row>(rows: T[], opts: MoverOptions): { gained: T[]; lost: T[] } {
  const changeField = opts.changeField ?? `${opts.metric}_change`;
  const limit = opts.limit ?? 5;
  const sign = opts.lowerIsBetter ? -1 : 1;

  const scored = rows
    .map((r) => ({ row: r, delta: num(r[changeField]) }))
    .filter((x): x is { row: T; delta: number } => x.delta !== null && x.delta !== 0);

  const gained = scored.filter((x) => x.delta * sign > 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const lost = scored.filter((x) => x.delta * sign < 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    gained: gained.slice(0, limit).map((x) => x.row),
    lost: lost.slice(0, limit).map((x) => x.row),
  };
}

export interface SummaryOptions {
  metrics: MetricInput[];
}

/**
 * Totals for the period, the same totals for the previous period, and the movement between them.
 *
 * This is the line the model should quote first. Computing it here rather than letting the model
 * add up a truncated row list also removes a real failure mode: a summary derived from 50 shown
 * rows out of 4,000 is wrong, and nothing in the response would have said so.
 */
export function summarize<T extends Row>(rows: T[], opts: SummaryOptions): Row {
  const specs = opts.metrics.map(toSpec);
  const out: Row = { rows: rows.length };

  for (const s of specs) {
    const dp = s.agg === 'avg' ? 2 : 2;
    let cur: number | null;
    let prev: number | null;

    if (s.agg === 'avg') {
      cur = weightedAvg(rows, s.field, s.weightField);
      prev = weightedAvg(rows, s.prevField, s.weightField);
    } else {
      cur = sum(rows, s.field);
      prev = sum(rows, s.prevField);
    }

    out[s.field] = cur === null ? null : round(cur, dp);
    out[s.prevField] = prev === null ? null : round(prev, dp);
    out[`${s.field}_change`] = cur === null || prev === null ? null : round(cur - prev, dp);
    out[`${s.field}_pct`] = pctChange(cur, prev);
  }
  return out;
}

/** Sum of the non-null values, or null when the column is absent everywhere. */
function sum<T extends Row>(rows: T[], field: string): number | null {
  let total = 0;
  let seen = false;
  for (const r of rows) {
    const n = num(r[field]);
    if (n === null) continue;
    total += n;
    seen = true;
  }
  return seen ? total : null;
}

/** Mean of the non-null values, weighted by `weightField` when one is given. */
function weightedAvg<T extends Row>(rows: T[], field: string, weightField?: string): number | null {
  let acc = 0;
  let weight = 0;
  for (const r of rows) {
    const n = num(r[field]);
    if (n === null) continue;
    const w = weightField ? (num(r[weightField]) ?? 0) : 1;
    if (w <= 0) continue;
    acc += n * w;
    weight += w;
  }
  return weight > 0 ? acc / weight : null;
}

export interface DiffOptions {
  key: string;
  metrics: MetricInput[];
  /** How many appeared/disappeared entries to keep. */
  limit?: number;
}

/**
 * Full outer diff of two row sets on `key`.
 *
 * Needed because "what changed" includes things that are not in the current period at all: a cited
 * domain that vanished is invisible to any join driven by today's rows, and it is often the whole
 * answer to why citations fell.
 */
export function diffRows<T extends Row>(
  current: T[],
  previous: T[],
  opts: DiffOptions,
): { rows: Row[]; appeared: Row[]; disappeared: Row[] } {
  const specs = opts.metrics.map(toSpec);
  const limit = opts.limit ?? 10;
  const prevIndex = new Map<string, T>();
  for (const r of previous) prevIndex.set(String(r[opts.key] ?? ''), r);
  const curKeys = new Set(current.map((r) => String(r[opts.key] ?? '')));

  const joined = withDeltas(current, { key: opts.key, metrics: opts.metrics, prevRows: previous });

  // Prev-only rows, rebuilt with zeroed current values so they share the shape of everything else.
  const gone: Row[] = [];
  for (const [k, r] of prevIndex) {
    if (curKeys.has(k)) continue;
    const row: Row = { [opts.key]: r[opts.key] };
    for (const s of specs) {
      const prev = num(r[s.prevField] ?? r[s.field]) ?? 0;
      row[s.field] = 0;
      row[s.prevField] = prev;
      row[`${s.field}_change`] = -prev;
      row[`${s.field}_pct`] = pctChange(0, prev);
    }
    gone.push(row);
  }

  const lead = specs[0];
  const byLead = (a: Row, b: Row) => Math.abs(num(b[lead.field]) ?? 0) - Math.abs(num(a[lead.field]) ?? 0);
  const byLost = (a: Row, b: Row) => (num(b[lead.prevField]) ?? 0) - (num(a[lead.prevField]) ?? 0);

  const appeared = joined
    .filter((r) => (num(r[lead.prevField]) ?? 0) === 0 && (num(r[lead.field]) ?? 0) > 0)
    .sort(byLead)
    .slice(0, limit);

  return { rows: [...joined, ...gone], appeared, disappeared: gone.sort(byLost).slice(0, limit) };
}

/**
 * Totals for two separately-fetched row sets, and the movement between them.
 *
 * For the pipes with no `_prev` twins whose rows are a time series: fetching the whole double
 * window in ONE query and splitting it here by bucket costs one round trip instead of two, and
 * guarantees both halves were computed under identical filters.
 */
export function summarizeVs<T extends Row>(current: T[], previous: T[], opts: SummaryOptions): Row {
  const cur = summarize(current, opts);
  const prev = summarize(previous, opts);
  const out: Row = { rows: current.length, prev_rows: previous.length };

  for (const s of opts.metrics.map(toSpec)) {
    const c = num(cur[s.field]);
    const p = num(prev[s.field]);
    out[s.field] = c;
    out[s.prevField] = p;
    out[`${s.field}_change`] = c === null || p === null ? null : round(c - p, 2);
    out[`${s.field}_pct`] = pctChange(c, p);
  }
  return out;
}
