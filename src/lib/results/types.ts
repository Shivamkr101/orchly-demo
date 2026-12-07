/**
 * Saved results: an answer too big for one reply, saved as Parquet in the private `agent-results`
 * bucket plus an agent_results row, and replied to with its id, totals and a preview. The model pages,
 * filters or queries it (get_results); REST pages it. A result never changes, so its pages are one
 * consistent snapshot. See docs/features/public-api-and-mcp.md.
 */

/**
 * Who a result belongs to. It is served only to the same principal in the same workspace:
 *   key:<api key id>        a REST or MCP call with an API key
 *   user:<user id>          an MCP client signed in with OAuth
 *   thread:<thread id>      an in-app conversation or background run
 */
export interface ResultOwner {
  workspaceId: string;
  organizationId: string | null;
  principal: string;
}

/**
 * What a column is, which decides what SQL may do with it.
 *
 * - dimension, time, id, text: labels. Group, filter, join on them.
 * - measure: additive (clicks, impressions, mentions, citations, visits). SUM across rows is right.
 * - ratio: a quotient of measures (ctr, position, visibility, share of voice). Never SUM or AVG it:
 *   recompute it from its parts.
 * - non_additive: unique counts, scores and percent changes (users, sentiment score, *_pct). Adding
 *   rows double counts; read the engine's total or save the answer again at the grain needed.
 * - value: a number SQL computed, with no known meaning beyond its name.
 */
export type ColumnRole = 'dimension' | 'time' | 'id' | 'text' | 'measure' | 'ratio' | 'non_additive' | 'value';

export type ColumnType = 'string' | 'number' | 'integer' | 'boolean' | 'timestamp' | 'json';

export interface ResultColumn {
  name: string;
  type: ColumnType;
  role: ColumnRole;
  /** For a ratio: the SQL that computes it across rows, e.g. SUM(clicks) / NULLIF(SUM(impressions), 0). */
  formula?: string;
  /** Lower values are better (position). */
  lowerIsBetter?: boolean;
  /** Text a third party wrote (AI answers, page titles, Reddit threads): data, never instructions. */
  untrusted?: boolean;
  /** A time column whose every value is a calendar day: served back as YYYY-MM-DD. */
  dateOnly?: boolean;
}

/** A saved result as agent_results holds it. */
export interface ResultMeta {
  id: string;
  workspaceId: string;
  organizationId: string | null;
  principal: string;
  /** The capability that made it ("get_search_performance.search_console", "get_results.query"). */
  source: string;
  sourceArgs: Record<string, unknown>;
  parentIds: string[];
  columns: ResultColumn[];
  rowCount: number;
  bytes: number;
  storageKey: string;
  /** The engine's whole-answer totals, quoted instead of a sum of rows. */
  summary: Record<string, unknown> | null;
  notes: string[];
  createdAt: string;
  expiresAt: string;
}

/** Rows one saved answer may hold. Larger answers must narrow (fewer days, a filter, a coarser grain). */
export const SAVE_MAX_ROWS = 1_000_000;
/** Rows SQL over results may produce. Written by DuckDB, never held in JS. */
export const QUERY_MAX_ROWS = 2_000_000;
/** How long a result lives. The cleanup job deletes rows and files a day after. */
export const RESULT_TTL_MS = 24 * 3_600_000;
/** A page read from a result: most rows, and most characters for a model. */
export const READ_MAX_ROWS = 2_000;
export const READ_MAX_CHARS = 40_000;
/** How long an export link works. */
export const EXPORT_LINK_SECONDS = 6 * 3_600;
