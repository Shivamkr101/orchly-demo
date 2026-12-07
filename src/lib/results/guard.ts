import type { DuckDBConnection } from '@duckdb/node-api';
import { OpError } from '@/lib/ops/types';
import { loadDuck } from './duck';
import type { ResultColumn } from './types';

/*
 * What SQL over results may say.
 *
 * Isolation does NOT rest on this file: the sandbox (duck.ts) already makes every other file, URL
 * and setting unreachable. This guard turns a mistake into an instruction before it becomes a
 * confident wrong number:
 *
 *   - exactly one statement, and it is a SELECT (or WITH ... SELECT);
 *   - tables are this caller's results (or the query's own CTEs), never a table function;
 *   - the METRIC CONTRACT: a ratio (ctr, position, visibility, share of voice) or a non-additive
 *     column (users, sentiment score, *_pct) is never summed or averaged across rows. AVG(position)
 *     over queries is not the site's average position. The error gives the right SQL.
 *
 * The contract follows column NAMES through the parsed query. A column renamed in a CTE and then
 * summed gets past it; that is deliberate, not an accident, and the roles were in every answer.
 */

/** Aggregates that add or average across rows. min, max, count, first, any_value are fine on a ratio. */
const SUMMING = new Set([
  'sum', 'fsum', 'sumkahan', 'kahan_sum', 'sum_no_overflow', 'avg', 'mean', 'favg', 'median', 'quantile',
  'quantile_cont', 'quantile_disc', 'geomean', 'geometric_mean', 'product', 'weighted_avg', 'wavg',
]);

type Node = Record<string, unknown>;

function walk(node: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(node)) { for (const x of node) walk(x, visit); return; }
  if (!node || typeof node !== 'object') return;
  const n = node as Node;
  visit(n);
  for (const v of Object.values(n)) if (v && typeof v === 'object') walk(v, visit);
}

function columnRefs(node: unknown): string[] {
  const out: string[] = [];
  walk(node, (n) => {
    if (n.class === 'COLUMN_REF' && Array.isArray(n.column_names)) {
      const parts = n.column_names as string[];
      out.push(String(parts[parts.length - 1]).toLowerCase());
    }
  });
  return out;
}

const bad = (message: string, fix: string) => new OpError('validation_error', message, undefined, fix);

/** Check `sql` against the results it may read (id -> columns). Returns the ids it reads. */
export async function checkSql(c: DuckDBConnection, sql: string, tables: Map<string, ResultColumn[]>): Promise<string[]> {
  const text = sql.trim().replace(/;+\s*$/, '');
  const ids = [...tables.keys()].join(', ') || 'none yet';
  if (!text) throw bad('The SQL is empty.', 'Send one SELECT over your results, e.g. SELECT * FROM r_abcdefghijklmnop LIMIT 20.');

  const extracted = await c.extractStatements(text).catch((e: Error) => {
    throw bad(`The SQL does not parse: ${e.message.split('\n')[0]}`, 'Fix the syntax. The dialect is DuckDB.');
  });
  if (extracted.count !== 1) throw bad(`Send exactly one statement; this has ${extracted.count}.`, 'Combine steps with WITH ... AS (...) SELECT ....');
  const prepared = await extracted.prepare(0).catch((e: Error) => {
    throw bad(`The SQL cannot run: ${e.message.split('\n')[0]}`, `Tables are your result ids: ${ids}. Column names are in each result's columns.`);
  });
  const { StatementType } = await loadDuck();
  if (prepared.statementType !== StatementType.SELECT) {
    throw bad('Only a SELECT can run here.', 'Results are read-only. To make a new table, SELECT it: the output is saved as a new result.');
  }

  const reader = await c.runAndReadAll(`SELECT json_serialize_sql(${`'${text.replace(/'/g, "''")}'`}) AS j`);
  const ast = JSON.parse(String(reader.getRowObjectsJson()[0]?.j ?? '{}')) as Node;
  if (ast.error) throw bad('Only a plain SELECT can run here (no PRAGMA, SET, SHOW or DESCRIBE).', 'Each result\'s columns are listed with it (get_results view list).');

  const ctes = new Set<string>();
  const read = new Set<string>();
  walk(ast, (n) => {
    const map = (n.cte_map as { map?: Array<{ key: string }> } | undefined)?.map;
    if (map) for (const m of map) ctes.add(String(m.key).toLowerCase());
  });
  walk(ast, (n) => {
    if (n.type === 'TABLE_FUNCTION') {
      throw bad('Table functions (read_parquet, read_csv, range, ...) cannot be used here.', 'Read your results by their ids, e.g. FROM r_abcdefghijklmnop.');
    }
    if (n.type === 'BASE_TABLE') {
      const name = String(n.table_name ?? '').toLowerCase();
      if (ctes.has(name)) return;
      if (!tables.has(name)) throw bad(`"${n.table_name}" is not one of your results.`, `Tables are your result ids: ${ids}.`);
      read.add(name);
    }
  });

  // The metric contract, by name, over every result the query reads.
  const guarded = new Map<string, ResultColumn>();
  for (const id of read) for (const col of tables.get(id) ?? []) {
    if (col.role === 'ratio' || col.role === 'non_additive') guarded.set(col.name.toLowerCase(), col);
  }
  if (guarded.size) {
    walk(ast, (n) => {
      const fn = String(n.function_name ?? '').toLowerCase();
      if (!(n.class === 'FUNCTION' || n.class === 'WINDOW' || n.class === 'AGGREGATE') || !SUMMING.has(fn)) return;
      const refs = columnRefs(n.children ?? n);
      for (const ref of refs) {
        const col = guarded.get(ref);
        if (!col) continue;
        // SUM(position * impressions) is the weighted form the formula itself asks for.
        const weights = refs.filter((r) => r !== ref);
        if (fn === 'sum' && col.formula && weights.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(col.formula!))) continue;
        if (col.role === 'ratio') {
          throw bad(`${col.name} is a ratio, so ${fn.toUpperCase()}(${col.name}) across rows is not the ${col.name} of the total.`,
            col.formula ? `Compute it from its parts: ${col.formula}.` : 'Compute it from its numerator and denominator: SUM of each, then divide.');
        }
        throw bad(`${col.name} cannot be added up across rows: it is a unique count, a score or a percent change, so ${fn.toUpperCase()}(${col.name}) double counts.`,
          'Use the summary that came with the result, or ask for the answer again at the grain you need. MAX, MIN and row comparisons are fine.');
      }
    });
  }
  return [...read];
}
