import type { DuckDBConnection, DuckDBInstance as DuckDBInstanceType } from '@duckdb/node-api';
import { OpError } from '@/lib/ops/types';
import type { ColumnType, ResultColumn } from './types';
import { log } from '@/lib/log';

/*
 * DuckDB: the engine under SQL over results and the writer of every result file.
 *
 * One fresh in-memory instance per call, never shared, so nothing one workspace loads is visible to
 * another workspace's call on the same warm instance.
 *
 * The SANDBOX (withSandbox) is what makes the model's SQL safe without trusting it. Before any SQL
 * runs, the instance may read exactly the result files it was handed (allowed_paths), external
 * access is off (no other file, no URL, no ATTACH, no extension install or load), and the
 * configuration is locked so the SQL cannot turn any of it back on. Each result is a view named by
 * its id. The files hold only rows a workspace-scoped read already returned, and the instance has no
 * credential and no network, so reading another workspace's data is impossible by construction.
 */

type DuckModule = typeof import('@duckdb/node-api');
let duckModule: Promise<DuckModule> | null = null;

/** DuckDB, loaded on first use: a native addon that fails to load must fail only the result tools. */
export function loadDuck(): Promise<DuckModule> {
  duckModule ??= import('@duckdb/node-api').catch((e) => {
    duckModule = null;
    void log.error('DuckDB failed to load', e);
    throw new OpError('unavailable', 'Saved results are unavailable on this server right now.', undefined, 'Retry shortly, or ask for a smaller answer.');
  });
  return duckModule;
}

const BASE_CONFIG = {
  threads: '2',
  memory_limit: '1GB',
  autoinstall_known_extensions: 'false',
  autoload_known_extensions: 'false',
};

async function open(): Promise<{ inst: DuckDBInstanceType; c: DuckDBConnection }> {
  const { DuckDBInstance } = await loadDuck();
  const inst = await DuckDBInstance.create(':memory:', BASE_CONFIG);
  return { inst, c: await inst.connect() };
}

/** How long one SQL statement may run before it is interrupted. */
const SQL_TIMEOUT_MS = 25_000;

export const sqlIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;
export const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;

const DUCK_TYPE: Record<ColumnType, string> = {
  string: 'VARCHAR', number: 'DOUBLE', integer: 'BIGINT', boolean: 'BOOLEAN', timestamp: 'TIMESTAMP', json: 'VARCHAR',
};

/** A sandbox over some result files: one view per result id, external access off, config locked. */
export async function withSandbox<T>(
  files: Array<{ id: string; path: string }>,
  outDir: string | null,
  run: (c: DuckDBConnection) => Promise<T>,
): Promise<T> {
  const { inst, c } = await open();
  try {
    await c.run(`SET allowed_paths = [${files.map((f) => sqlString(f.path)).join(', ')}]`);
    if (outDir) await c.run(`SET allowed_directories = [${sqlString(outDir)}]`);
    await c.run('SET enable_external_access = false');
    for (const f of files) await c.run(`CREATE VIEW ${sqlIdent(f.id)} AS SELECT * FROM read_parquet(${sqlString(f.path)})`);
    await c.run('SET lock_configuration = true');
    return await withInterrupt(c, () => run(c));
  } finally {
    c.closeSync();
    inst.closeSync();
  }
}

async function withInterrupt<T>(c: DuckDBConnection, work: () => Promise<T>): Promise<T> {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { c.interrupt(); } catch { /* closed */ }
  }, SQL_TIMEOUT_MS);
  try {
    return await work();
  } catch (e) {
    if (timedOut) {
      throw new OpError('upstream_timeout', `The SQL ran longer than ${SQL_TIMEOUT_MS / 1000} s and was stopped.`, undefined,
        'Aggregate earlier (GROUP BY before joining), filter first, or join on fewer rows.');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** A JS value as the column's type, or null. Never NaN, never Infinity. */
function coerce(v: unknown, t: ColumnType): string | number | boolean | null {
  if (v === null || v === undefined || v === '') return t === 'string' && v === '' ? '' : null;
  switch (t) {
    case 'number': { const n = Number(v); return Number.isFinite(n) ? n : null; }
    case 'integer': { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : null; }
    case 'boolean': return v === true || v === 'true' || v === 1 || v === '1';
    case 'json': return typeof v === 'string' ? v : JSON.stringify(v);
    case 'timestamp': {
      const s = String(v);
      const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/(T[\d:.]+)$/, '$1Z'));
      return Number.isFinite(d.getTime()) ? d.toISOString().replace('T', ' ').replace('Z', '') : null;
    }
    default: return typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}

/**
 * Write rows to a zstd Parquet file with the given columns. Rows go in through the appender and the
 * file is written from a SELECT that casts timestamps, so the file carries real types.
 */
export async function writeParquet(rows: Array<Record<string, unknown>>, given: ResultColumn[], path: string): Promise<void> {
  const columns: ResultColumn[] = given.length ? given : [{ name: 'no_rows', type: 'string', role: 'text' }];
  const { inst, c } = await open();
  try {
    const stage = (t: ColumnType) => (t === 'timestamp' ? 'VARCHAR' : DUCK_TYPE[t]);
    await c.run(`CREATE TABLE t (${columns.map((col) => `${sqlIdent(col.name)} ${stage(col.type)}`).join(', ')})`);
    const app = await c.createAppender('t');
    for (const row of rows) {
      for (const col of columns) {
        const v = coerce(row[col.name], col.type);
        if (v === null) app.appendNull();
        else if (col.type === 'number') app.appendDouble(v as number);
        else if (col.type === 'integer') app.appendBigInt(BigInt(v as number));
        else if (col.type === 'boolean') app.appendBoolean(v as boolean);
        else app.appendVarchar(String(v));
      }
      app.endRow();
    }
    app.flushSync();
    app.closeSync();
    const select = columns.map((col) => (col.type === 'timestamp'
      ? `TRY_CAST(${sqlIdent(col.name)} AS TIMESTAMP) AS ${sqlIdent(col.name)}`
      : sqlIdent(col.name))).join(', ');
    await c.run(`COPY (SELECT ${select} FROM t) TO ${sqlString(path)} (FORMAT parquet, COMPRESSION zstd)`);
  } finally {
    c.closeSync();
    inst.closeSync();
  }
}

/** A DuckDB result type as one of ours. */
export function columnTypeOf(duck: string): ColumnType {
  const t = duck.toUpperCase();
  if (/^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT)$/.test(t)) return 'integer';
  if (/^(FLOAT|DOUBLE|REAL)$/.test(t) || t.startsWith('DECIMAL')) return 'number';
  if (t === 'BOOLEAN') return 'boolean';
  if (t.startsWith('TIMESTAMP') || t === 'DATE') return 'timestamp';
  if (t.startsWith('STRUCT') || t.startsWith('MAP') || t.endsWith('[]') || t.startsWith('LIST') || t === 'JSON') return 'json';
  return 'string';
}

/**
 * Plain JSON values for rows read back with getRowObjectsJson, which renders 64-bit integers as
 * strings: integer columns become numbers again when they fit. Nothing else is touched.
 */
export function jsonRows(rows: Array<Record<string, unknown>>, columns: Array<Pick<ResultColumn, 'name' | 'type'>>): Array<Record<string, unknown>> {
  const ints = columns.filter((c) => c.type === 'integer').map((c) => c.name);
  if (!ints.length) return rows;
  return rows.map((r) => {
    const out = { ...r };
    for (const k of ints) {
      const v = out[k];
      if (typeof v === 'string' && Number.isSafeInteger(Number(v))) out[k] = Number(v);
    }
    return out;
  });
}
