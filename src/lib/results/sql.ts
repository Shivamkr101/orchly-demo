import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { OpError } from '@/lib/ops/types';
import { columnTypeOf, jsonRows, sqlIdent, sqlString, withSandbox } from './duck';
import { checkSql } from './guard';
import { exportKey, loadResults, localFile, newResultId, persistFile, scratchDir, signedDownload, uploadFile } from './store';
import { EXPORT_LINK_SECONDS, QUERY_MAX_ROWS, type ColumnRole, type ResultColumn, type ResultMeta, type ResultOwner } from './types';

/** The result ids an SQL text names. */
function referencedIds(sql: string): string[] {
  return [...new Set((sql.match(/\br_[a-z2-7]{16}\b/gi) ?? []).map((x) => x.toLowerCase()))];
}

/**
 * An output column's role, inherited from an input column of the same name (SUM(clicks) AS clicks
 * is still a measure; SUM(clicks)/SUM(impressions) AS ctr is still a ratio). A new name is a
 * `value`, or a dimension if it is text.
 */
function outputColumn(name: string, duckType: string, inputs: Map<string, ResultColumn>): ResultColumn {
  const type = columnTypeOf(duckType);
  const from = inputs.get(name.toLowerCase());
  if (from) return { ...from, name, type };
  const role: ColumnRole = type === 'number' || type === 'integer' ? 'value' : type === 'timestamp' ? 'time' : type === 'json' ? 'text' : 'dimension';
  return { name, type, role };
}

export interface SqlOutcome {
  meta: ResultMeta;
  preview: Array<Record<string, unknown>>;
}

/** Run one SELECT over this owner's results and save its output as a new result. */
export async function runResultSql(owner: ResultOwner, sql: string, previewRows: number): Promise<SqlOutcome> {
  const ids = referencedIds(sql);
  if (!ids.length) {
    throw new OpError('validation_error', 'The SQL reads no result.', undefined,
      'Name a result id as the table, e.g. SELECT * FROM r_abcdefghijklmnop LIMIT 20. Results come from reads that were too big for one reply.');
  }
  const inputs = await loadResults(owner, ids);
  const files = await Promise.all(inputs.map(async (m) => ({ id: m.id, path: await localFile(m) })));
  const tables = new Map(inputs.map((m) => [m.id, m.columns]));
  const byName = new Map<string, ResultColumn>();
  for (const m of inputs) for (const c of m.columns) if (!byName.has(c.name.toLowerCase())) byName.set(c.name.toLowerCase(), c);

  const out = await scratchDir();
  const outPath = join(out, 'out.parquet');
  try {
    const { columns, rowCount, preview } = await withSandbox(files, out, async (c) => {
      await checkSql(c, sql, tables);
      const text = sql.trim().replace(/;+\s*$/, '');
      // Checked as exactly one SELECT, so wrapping it cannot add a statement; the newline keeps a
      // trailing -- comment from eating the ")".
      await c.run(`CREATE TEMP TABLE __out AS SELECT * FROM (${text}\n) AS q LIMIT ${QUERY_MAX_ROWS + 1}`);
      const count = Number((await c.runAndReadAll('SELECT count(*) AS n FROM __out')).getRowObjectsJson()[0].n);
      if (count > QUERY_MAX_ROWS) {
        throw new OpError('validation_error', `The query produces more than ${QUERY_MAX_ROWS.toLocaleString('en-US')} rows.`, undefined,
          'Aggregate (GROUP BY) or filter before returning rows.');
      }
      const described = (await c.runAndReadAll('DESCRIBE __out')).getRowObjectsJson() as Array<{ column_name: string; column_type: string }>;
      const cols = described.map((d) => outputColumn(String(d.column_name), String(d.column_type), byName));
      await c.run(`COPY __out TO ${sqlString(outPath)} (FORMAT parquet, COMPRESSION zstd)`);
      const head = (await c.runAndReadAll(`SELECT * FROM __out LIMIT ${Math.max(0, previewRows)}`)).getRowObjectsJson() as Array<Record<string, unknown>>;
      return { columns: cols, rowCount: count, preview: jsonRows(head, cols) };
    });
    const meta = await persistFile(owner, newResultId(), outPath, rowCount, {
      source: 'get_results.query',
      sourceArgs: { sql },
      columns,
      notes: [...new Set(inputs.flatMap((m) => m.notes))].slice(0, 6),
      parentIds: inputs.map((m) => m.id),
    });
    return { meta, preview };
  } catch (e) {
    if (e instanceof OpError) throw e;
    const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
    throw new OpError('validation_error', `The SQL failed: ${msg}`, undefined,
      `Tables are ${ids.join(', ')}; their columns are listed with each result. The dialect is DuckDB.`);
  } finally {
    await rm(out, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * A page of one result: optionally some columns, optionally sorted. Days come back as YYYY-MM-DD and
 * other times as "YYYY-MM-DD HH:MM:SS"; JSON columns are parsed. The file never changes, so pages
 * read one after another are one consistent snapshot.
 */
export async function readResultPage(owner: ResultOwner, id: string, opts: { offset: number; limit: number; columns?: string[]; orderBy?: string; desc?: boolean }): Promise<{ meta: ResultMeta; rows: Array<Record<string, unknown>>; columns: ResultColumn[] }> {
  const [meta] = await loadResults(owner, [id]);
  const known = new Map(meta.columns.map((c) => [c.name.toLowerCase(), c]));
  const pick = (opts.columns?.length ? opts.columns : meta.columns.map((c) => c.name)).map((n) => {
    const c = known.get(n.toLowerCase());
    if (!c) throw new OpError('validation_error', `${meta.id} has no column "${n}".`, { allowed: meta.columns.map((x) => x.name) }, `Columns: ${meta.columns.map((x) => x.name).join(', ')}.`);
    return c;
  });
  const order = opts.orderBy ? known.get(opts.orderBy.toLowerCase()) : undefined;
  if (opts.orderBy && !order) throw new OpError('validation_error', `${meta.id} has no column "${opts.orderBy}" to sort by.`, undefined, `Columns: ${meta.columns.map((x) => x.name).join(', ')}.`);
  const select = pick.map((c) => {
    const col = sqlIdent(c.name);
    return c.type === 'timestamp' ? `strftime(${col}, '${c.dateOnly ? '%Y-%m-%d' : '%Y-%m-%d %H:%M:%S'}') AS ${col}` : col;
  }).join(', ');
  const path = await localFile(meta);
  const raw = await withSandbox([{ id: meta.id, path }], null, async (c) => {
    const sql = `SELECT ${select} FROM ${sqlIdent(meta.id)}${order ? ` ORDER BY ${sqlIdent(order.name)} ${opts.desc ? 'DESC' : 'ASC'} NULLS LAST` : ''} LIMIT ${Math.max(0, Math.floor(opts.limit))} OFFSET ${Math.max(0, Math.floor(opts.offset))}`;
    return (await c.runAndReadAll(sql)).getRowObjectsJson() as Array<Record<string, unknown>>;
  });
  const typed = jsonRows(raw, pick.map((c) => (c.type === 'timestamp' ? { ...c, type: 'string' as const } : c)));
  const json = pick.filter((c) => c.type === 'json').map((c) => c.name);
  const rows = json.length ? typed.map((r) => {
    const o = { ...r };
    for (const k of json) {
      if (typeof o[k] !== 'string') continue;
      try { o[k] = JSON.parse(o[k] as string); } catch { /* text that only looked like JSON */ }
    }
    return o;
  }) : typed;
  return { meta, rows, columns: pick };
}

/** Write a result as CSV, JSON Lines or Parquet and return a link to it that works without signing in. */
export async function exportResult(owner: ResultOwner, id: string, format: 'csv' | 'jsonl' | 'parquet', name?: string): Promise<{ meta: ResultMeta; url: string; expiresAt: string; bytes: number; fileName: string }> {
  const [meta] = await loadResults(owner, [id]);
  const path = await localFile(meta);
  const base = (name ?? meta.id).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || meta.id;
  const fileName = `${base.replace(/\.(csv|jsonl|parquet)$/i, '')}.${format}`;
  const key = exportKey(meta, format);
  if (format === 'parquet') {
    const bytes = await uploadFile(key, path);
    return { meta, ...(await signedDownload(key, fileName, EXPORT_LINK_SECONDS)), bytes, fileName };
  }
  const out = await scratchDir();
  try {
    const file = join(out, `export.${format}`);
    await withSandbox([{ id: meta.id, path }], out, async (c) => {
      const opts = format === 'csv' ? '(FORMAT csv, HEADER true)' : '(FORMAT json)';
      await c.run(`COPY (SELECT * FROM ${sqlIdent(meta.id)}) TO ${sqlString(file)} ${opts}`);
    });
    const bytes = await uploadFile(key, file, format === 'csv' ? 'text/csv' : 'application/x-ndjson');
    return { meta, ...(await signedDownload(key, fileName, EXPORT_LINK_SECONDS)), bytes, fileName };
  } finally {
    await rm(out, { recursive: true, force: true }).catch(() => {});
  }
}
