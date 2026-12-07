/**
 * Applies the generated ClickHouse schema (clickhouse-schema.generated.ts) to the configured server,
 * idempotently: run it at every container start, or with scripts/analytics/migrate-clickhouse.ts.
 * Each object's hash is recorded in `_orchly_schema`; an object whose hash is unchanged is skipped.
 * What it changes after install, and what it leaves to a person: docs/platform/analytics.md.
 */
import { CLICKHOUSE_SCHEMA } from './clickhouse-schema.generated';
import type { SchemaObject, SchemaTable } from './clickhouse-schema';
import { chIdent, clickhouseConfig, clickhouseExec, clickhouseJson, type ClickHouseConfig } from './clickhouse-http';

const SCHEMA_TABLE = '_orchly_schema';

export interface MigrateReport {
  created: string[];
  altered: string[];
  /** Materialized views dropped and created again because their SQL changed. */
  recreated: string[];
  unchanged: string[];
  /** Changes the migration will not make on a table holding data; each needs a person. */
  manual: string[];
  warnings: string[];
}

export interface MigrateOptions {
  config?: ClickHouseConfig;
  /** Create CLICKHOUSE_DATABASE first when it does not exist. */
  createDatabase?: boolean;
  schema?: readonly SchemaObject[];
  env?: Record<string, string | undefined>;
}

const squash = (s: string | undefined) => (s ?? '').replace(/[\s`]/g, '');

/** The `create` statement's settings: a DDL can take longer than a read. */
const DDL = { timeoutMs: 120_000 } as const;

export async function migrateClickHouse(opts: MigrateOptions = {}): Promise<MigrateReport> {
  const config = opts.config ?? clickhouseConfig(opts.env);
  const schema = opts.schema ?? CLICKHOUSE_SCHEMA;
  const report: MigrateReport = { created: [], altered: [], recreated: [], unchanged: [], manual: [], warnings: [] };
  const exec = (sql: string, label: string, settings?: Record<string, string | number>) => clickhouseExec({ sql, label, config, settings, ...DDL });
  const select = async <T>(sql: string) => (await clickhouseJson<T>({ sql, label: 'schema read', config, settings: { output_format_json_quote_64bit_integers: 0 }, ...DDL })).data;

  if (opts.createDatabase && config.database) {
    await clickhouseExec({ sql: `CREATE DATABASE IF NOT EXISTS ${chIdent(config.database)}`, label: 'create database', config: { ...config, database: undefined }, ...DDL });
  }

  // Every DateTime column and toDate() in the pipes assumes UTC, as on Tinybird.
  const [{ tz }] = await select<{ tz: string }>('SELECT timezone() AS tz');
  if (!['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT', 'Zulu'].includes(tz)) {
    throw new Error(`ClickHouse runs in time zone ${tz}; Orchly's analytics need UTC (set <timezone>UTC</timezone> in the server config)`);
  }

  await exec(
    `CREATE TABLE IF NOT EXISTS ${chIdent(SCHEMA_TABLE)} (object String, kind LowCardinality(String), hash String, applied_at DateTime64(3) DEFAULT now64(3)) ENGINE = ReplacingMergeTree(applied_at) ORDER BY object`,
    'create schema table',
  );
  const applied = new Map(
    // Aliased apart from the column it aggregates: older analyzers misread `argMax(hash, ...) AS hash`.
    (await select<{ object: string; latest: string }>(`SELECT object, argMax(hash, applied_at) AS latest FROM ${chIdent(SCHEMA_TABLE)} GROUP BY object`))
      .map((r) => [r.object, r.latest]),
  );
  const liveTables = new Map(
    (await select<{ name: string; engine: string; sorting_key: string; partition_key: string }>(
      'SELECT name, engine, sorting_key, partition_key FROM system.tables WHERE database = currentDatabase()',
    )).map((t) => [t.name, t]),
  );
  const liveColumns = new Map<string, { name: string; type: string }[]>();
  for (const c of await select<{ table: string; name: string; type: string }>(
    'SELECT table, name, type FROM system.columns WHERE database = currentDatabase() ORDER BY table, position',
  )) liveColumns.set(c.table, [...(liveColumns.get(c.table) ?? []), { name: c.name, type: c.type }]);

  const record = async (o: SchemaObject) => {
    await clickhouseExec({
      sql: `INSERT INTO ${chIdent(SCHEMA_TABLE)} (object, kind, hash) FORMAT JSONEachRow`,
      body: JSON.stringify({ object: o.name, kind: o.kind, hash: o.hash }),
      label: 'record schema',
      config,
      ...DDL,
    });
  };

  for (const o of schema) {
    const live = liveTables.get(o.name);
    if (o.kind === 'table') {
      if (!live) {
        await exec(o.create, `create table ${o.name}`);
        report.created.push(o.name);
        await record(o);
        continue;
      }
      if (applied.get(o.name) === o.hash) {
        report.unchanged.push(o.name);
        continue;
      }
      const problems = await alterTable(o, live, liveColumns.get(o.name) ?? [], exec, report);
      if (problems.length) report.manual.push(...problems);
      else await record(o);
      continue;
    }
    if (live && applied.get(o.name) === o.hash) {
      report.unchanged.push(o.name);
      continue;
    }
    // A view holds no rows (it writes to its target), so a changed one is dropped and created
    // again. Rows inserted into its source between the two statements are not copied.
    if (live) await exec(`DROP VIEW IF EXISTS ${chIdent(o.name)}`, `drop view ${o.name}`);
    await exec(o.create, `create view ${o.name}`);
    (live ? report.recreated : report.created).push(o.name);
    await record(o);
  }

  const known = new Set([...schema.map((o) => o.name), SCHEMA_TABLE]);
  for (const name of liveTables.keys()) {
    if (!known.has(name)) report.warnings.push(`${name} exists but is no longer in the schema; it was left in place`);
  }

  return report;
}

/**
 * Bring an existing table up to its definition with additive changes only: a new column is added
 * (with its default, so existing rows read the default) and a changed TTL is set without rewriting
 * parts. A changed type, engine, sorting key or partition key would mean rebuilding a table that
 * holds data, so it is reported for a person instead.
 */
async function alterTable(
  t: SchemaTable,
  live: { engine: string; sorting_key: string; partition_key: string },
  columns: { name: string; type: string }[],
  exec: (sql: string, label: string, settings?: Record<string, string | number>) => Promise<void>,
  report: MigrateReport,
): Promise<string[]> {
  const problems: string[] = [];
  const engine = t.create.match(/\nENGINE = (\w+)/)?.[1];
  if (engine && live.engine !== engine) problems.push(`${t.name}: engine is ${live.engine}, the schema says ${engine}`);
  if (squash(live.sorting_key) !== squash(t.sortingKey)) problems.push(`${t.name}: sorting key is (${live.sorting_key}), the schema says (${t.sortingKey ?? ''})`);
  if (squash(live.partition_key) !== squash(t.partitionKey)) problems.push(`${t.name}: partition key is ${live.partition_key || 'none'}, the schema says ${t.partitionKey ?? 'none'}`);

  const have = new Map(columns.map((c) => [c.name, c.type]));
  const alters: string[] = [];
  t.columns.forEach((c, i) => {
    const type = have.get(c.name);
    if (type === undefined) {
      const after = i === 0 ? 'FIRST' : `AFTER ${chIdent(t.columns[i - 1].name)}`;
      alters.push(`ADD COLUMN IF NOT EXISTS ${chIdent(c.name)} ${c.type}${c.default !== undefined ? ` DEFAULT ${c.default}` : ''} ${after}`);
    } else if (squash(type) !== squash(c.type)) {
      problems.push(`${t.name}.${c.name}: type is ${type}, the schema says ${c.type}`);
    }
  });
  const wanted = new Set(t.columns.map((c) => c.name));
  for (const c of columns) if (!wanted.has(c.name)) report.warnings.push(`${t.name}.${c.name} is no longer in the schema; it was left in place`);
  if (problems.length) return problems;

  for (const a of alters) await exec(`ALTER TABLE ${chIdent(t.name)} ${a}`, `alter table ${t.name}`);
  // Re-applying the TTL is cheap with materialize_ttl_after_modify=0: it applies as parts merge.
  if (t.ttl) await exec(`ALTER TABLE ${chIdent(t.name)} MODIFY TTL ${t.ttl}`, `ttl on ${t.name}`, { materialize_ttl_after_modify: 0 });
  report.altered.push(t.name);
  return [];
}

