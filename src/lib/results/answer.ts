import { recentResult, checkResultBudget } from './budget';
import { inferColumns } from './roles';
import { saveRows } from './store';
import { SAVE_MAX_ROWS, type ResultColumn, type ResultMeta, type ResultOwner } from './types';

/*
 * The reply for an answer that was saved instead of cut.
 *
 * Every surface gets this one shape: the id to work on, the columns with their roles (what may be
 * added up), the engine's totals, a preview that fits the reply, and how to go on. The model never
 * needs the rows to answer the headline; it needs them to explore, and that happens on our side.
 */

export interface SavedAnswer {
  result_id: string;
  row_count: number;
  expires_at: string;
  columns: Array<{ name: string; role: string; formula?: string; lower_is_better?: true; untrusted?: true }>;
  summary?: Record<string, unknown>;
  rows: Array<Record<string, unknown>>;
  rows_shown: number;
  notes?: string[];
  reused?: true;
  how_to_use: string;
}

const HOW_TO_USE =
  'The whole answer is saved as result_id; the rows shown are a part of it. Quote summary for totals, never a sum of shown rows. ' +
  'To explore: get_results view query with SQL over the id (DuckDB; tables are result ids), view read to page or sort it, view export for a CSV link. ' +
  'Columns with role ratio or non_additive must not be summed or averaged across rows: use the formula, or the summary.';

export function describeColumns(columns: ResultColumn[]): SavedAnswer['columns'] {
  return columns.map((c) => ({
    name: c.name,
    role: c.role,
    ...(c.formula ? { formula: c.formula } : {}),
    ...(c.lowerIsBetter ? { lower_is_better: true as const } : {}),
    ...(c.untrusted ? { untrusted: true as const } : {}),
  }));
}

/**
 * Save `rows` as a result. Reuses an identical answer from the last 5 minutes and refuses past the
 * workspace's daily allowance. Past SAVE_MAX_ROWS the rest is dropped with a note.
 */
export async function saveAnswerRows(owner: ResultOwner, p: {
  source: string;
  args: Record<string, unknown>;
  rows: Array<Record<string, unknown>>;
  summary?: Record<string, unknown> | null;
  notes?: string[];
  columns?: ResultColumn[];
}): Promise<{ meta: ResultMeta; reused: boolean }> {
  const reused = await recentResult(owner, p.source, p.args);
  if (reused) return { meta: reused, reused: true };
  await checkResultBudget(owner);
  const rows = p.rows.length > SAVE_MAX_ROWS ? p.rows.slice(0, SAVE_MAX_ROWS) : p.rows;
  const notes = [...(p.notes ?? [])];
  if (p.rows.length > SAVE_MAX_ROWS) notes.push(`Only the first ${SAVE_MAX_ROWS.toLocaleString('en-US')} of ${p.rows.length.toLocaleString('en-US')} rows were saved; ask for fewer days or a filter for the rest.`);
  const meta = await saveRows(owner, rows, {
    source: p.source,
    sourceArgs: p.args,
    columns: p.columns ?? inferColumns(rows),
    summary: p.summary ?? null,
    notes,
  });
  return { meta, reused: false };
}

/** Where a saved answer is, for a reply that already shows its own rows. */
export function savedRef(meta: ResultMeta, reused = false) {
  return {
    result_id: meta.id,
    row_count: meta.rowCount,
    expires_at: meta.expiresAt,
    columns: describeColumns(meta.columns),
    ...(reused ? { reused: true as const } : {}),
    how_to_use: HOW_TO_USE,
  };
}
