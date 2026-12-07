/**
 * Tinybird copy pipes on plain ClickHouse: render the copy's SQL like an endpoint and insert
 * its rows into the target, appending or replacing as the pipe's COPY_MODE says. Tinybird keeps
 * running its own schedules; on ClickHouse src/inngest/analytics-copies.ts runs the scheduled ones,
 * and scripts/analytics/run-copy.ts runs any copy on demand (backfills).
 */
import { chIdent, clickhouseExec, clickhouseJson } from './clickhouse-http';
import type { PipeParams } from './params';

/** A copy may scan a lot more than a dashboard read; Tinybird cancels its own after its plan limit. */
const COPY_TIMEOUT_MS = 10 * 60_000;

export interface CopyOutcome {
  copy: string;
  target: string;
  mode: 'append' | 'replace';
  columns: number;
}

export async function runCopy(name: string, params: PipeParams = {}): Promise<CopyOutcome> {
  const [{ PIPES }, { renderPipe }, { CLICKHOUSE_SCHEMA }] = await Promise.all([
    import('./pipes.generated'), import('./render'), import('./clickhouse-schema.generated'),
  ]);
  const def = PIPES[name];
  if (!def || def.kind !== 'copy' || !def.datasource) throw new Error(`${name} is not a copy pipe`);
  const target = CLICKHOUSE_SCHEMA.find((o) => o.kind === 'table' && o.name === def.datasource);
  if (!target || target.kind !== 'table') throw new Error(`${name}: target ${def.datasource} is not in the ClickHouse schema`);
  const mode = (def.copyMode ?? 'append').toLowerCase() === 'replace' ? 'replace' : 'append';
  const { sql } = renderPipe(name, params);
  const settings = { max_execution_time: COPY_TIMEOUT_MS / 1000 };
  const run = (statement: string, label: string) => clickhouseExec({ sql: statement, label, settings, timeoutMs: COPY_TIMEOUT_MS + 10_000 });

  /*
   * Tinybird matches a copy's output columns to the target's by name. INSERT ... SELECT matches by
   * position, so the column list is the copy's output names that the target has, in output order.
   * A target column the copy does not produce takes its default, as on Tinybird.
   */
  const { meta } = await clickhouseJson({ sql: `SELECT * FROM (\n${sql}\n) LIMIT 0`, label: `describe copy ${name}`, settings: { readonly: 2 }, timeoutMs: 60_000 });
  const targetColumns = new Set(target.columns.map((c) => c.name));
  const columns = meta.map((d) => d.name).filter((n) => targetColumns.has(n));
  if (!columns.length) throw new Error(`${name}: none of its output columns is a column of ${target.name}`);
  const list = columns.map(chIdent).join(', ');
  const insertInto = (table: string) => `INSERT INTO ${chIdent(table)} (${list})\nSELECT ${list}\nFROM (\n${sql}\n)`;

  if (mode === 'append') {
    await run(insertInto(target.name), `copy ${name}`);
  } else {
    // Replace without a window where the target is empty: fill a twin, then swap the two names.
    const twin = `${target.name}__copy_${Date.now().toString(36)}`;
    await run(`CREATE TABLE ${chIdent(twin)} AS ${chIdent(target.name)}`, `copy ${name}`);
    try {
      await run(insertInto(twin), `copy ${name}`);
      await run(`EXCHANGE TABLES ${chIdent(target.name)} AND ${chIdent(twin)}`, `copy ${name}`);
    } finally {
      await run(`DROP TABLE IF EXISTS ${chIdent(twin)}`, `copy ${name}`);
    }
  }
  return { copy: name, target: target.name, mode, columns: columns.length };
}
