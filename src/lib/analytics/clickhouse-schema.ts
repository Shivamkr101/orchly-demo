/**
 * The ClickHouse schema an install on plain ClickHouse needs, as DDL built from the Tinybird project:
 * one table per .datasource and one materialized view per materialization. Pure; the generator
 * (scripts/analytics/build-pipes.ts) writes the result to clickhouse-schema.generated.ts and the
 * migration (clickhouse-migrate.ts) applies it. Translation rules: docs/platform/analytics.md.
 */
import type { DatasourceSource } from './datasource-source';

interface SchemaColumn {
  name: string;
  type: string;
  default?: string;
}

export interface SchemaTable {
  kind: 'table';
  name: string;
  columns: SchemaColumn[];
  partitionKey?: string;
  sortingKey?: string;
  ttl?: string;
  create: string;
  /** Short hash of `create`: the migration re-checks the table when it changes. */
  hash: string;
}

interface SchemaView {
  kind: 'view';
  name: string;
  target: string;
  create: string;
  hash: string;
}

export type SchemaObject = SchemaTable | SchemaView;

const ident = (name: string) => `\`${name}\``;

const ENGINES = new Set(['MergeTree', 'ReplacingMergeTree', 'SummingMergeTree', 'AggregatingMergeTree']);

/** The engine clause. ENGINE_VER is ReplacingMergeTree's version column, as in Tinybird. */
function engineClause(ds: DatasourceSource): string {
  if (!ENGINES.has(ds.engine)) throw new Error(`${ds.name}: engine ${ds.engine} has no ClickHouse translation here yet`);
  if (ds.engineVer && ds.engine !== 'ReplacingMergeTree') throw new Error(`${ds.name}: ENGINE_VER on ${ds.engine}`);
  return ds.engineVer ? `${ds.engine}(${ident(ds.engineVer)})` : ds.engine;
}

/*
 * Tinybird reads each column from an NDJSON key named by its JSON path. ClickHouse's JSONEachRow
 * reads it from the key named like the column, and parses arrays natively, so a path is dropped
 * when it is `$.<column>` or `$.<column>[:]`. Any other path would need a rename at ingest, which
 * the adapter does not do, so it fails the generator instead of ingesting the wrong key.
 */
function checkJsonPath(ds: DatasourceSource): void {
  for (const c of ds.columns) {
    if (!c.jsonPath) continue;
    if (c.jsonPath !== `$.${c.name}` && c.jsonPath !== `$.${c.name}[:]`) {
      throw new Error(`${ds.name}.${c.name}: JSON path ${c.jsonPath} is not the column name; ClickHouse ingest maps keys by name`);
    }
  }
}

export function tableDdl(ds: DatasourceSource): string {
  checkJsonPath(ds);
  const body = [
    ...ds.columns.map((c) => `    ${ident(c.name)} ${c.type}${c.default !== undefined ? ` DEFAULT ${c.default}` : ''}`),
    ...ds.indexes.map((x) => `    INDEX ${ident(x.name)} ${x.expr} TYPE ${x.type} GRANULARITY ${x.granularity}`),
  ].join(',\n');
  return [
    `CREATE TABLE IF NOT EXISTS ${ident(ds.name)}\n(\n${body}\n)`,
    `ENGINE = ${engineClause(ds)}`,
    ...(ds.partitionKey ? [`PARTITION BY ${ds.partitionKey}`] : []),
    ds.sortingKey ? `ORDER BY (${ds.sortingKey})` : 'ORDER BY tuple()',
    ...(ds.ttl ? [`TTL ${ds.ttl}`] : []),
    ...(ds.settings ? [`SETTINGS ${ds.settings}`] : []),
  ].join('\n');
}

/** A Tinybird materialization: an insert trigger on the table its SQL reads first, writing to `target`. */
export function viewDdl(name: string, target: string, sql: string): string {
  return `CREATE MATERIALIZED VIEW IF NOT EXISTS ${ident(name)} TO ${ident(target)}\nAS\n${sql.trim()}`;
}
