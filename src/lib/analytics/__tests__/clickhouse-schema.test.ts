import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateClickHouse } from '../clickhouse-migrate';
import { tableDdl, viewDdl, type SchemaObject } from '../clickhouse-schema';
import { CLICKHOUSE_SCHEMA } from '../clickhouse-schema.generated';
import { parseDatasourceSource } from '../datasource-source';

const SOURCE = `TOKEN "app_ingest" APPEND

DESCRIPTION >
    Example events.

SCHEMA >
    \`workspace_id\` UUID \`json:$.workspace_id\`,
    \`tags\` Array(LowCardinality(String)) \`json:$.tags[:]\` DEFAULT [],
    \`n\` UInt32 \`json:$.n\` DEFAULT 0,

    \`ingested_at\` DateTime \`json:$.ingested_at\`

ENGINE "ReplacingMergeTree"
ENGINE_VER "ingested_at"
ENGINE_PARTITION_KEY ""
ENGINE_SORTING_KEY "workspace_id, n"
ENGINE_TTL "ingested_at + toIntervalDay(30)"
ENGINE_SETTINGS "index_granularity=1024"

INDEXES >
    idx_n n TYPE bloom_filter(0.01) GRANULARITY 1
`;

describe('datasource to ClickHouse DDL', () => {
  it('parses a datasource and writes its table', () => {
    const ds = parseDatasourceSource(SOURCE, 'example');
    expect(ds.columns.map((c) => c.name)).toEqual(['workspace_id', 'tags', 'n', 'ingested_at']);
    expect(ds.columns[1]).toEqual({ name: 'tags', type: 'Array(LowCardinality(String))', default: '[]', jsonPath: '$.tags[:]' });
    expect(ds.partitionKey).toBeUndefined();
    expect(tableDdl(ds)).toBe([
      'CREATE TABLE IF NOT EXISTS `example`',
      '(',
      '    `workspace_id` UUID,',
      '    `tags` Array(LowCardinality(String)) DEFAULT [],',
      '    `n` UInt32 DEFAULT 0,',
      '    `ingested_at` DateTime,',
      '    INDEX `idx_n` n TYPE bloom_filter(0.01) GRANULARITY 1',
      ')',
      'ENGINE = ReplacingMergeTree(`ingested_at`)',
      'ORDER BY (workspace_id, n)',
      'TTL ingested_at + toIntervalDay(30)',
      'SETTINGS index_granularity=1024',
    ].join('\n'));
    expect(viewDdl('mv_x', 'example', 'SELECT 1\n')).toBe('CREATE MATERIALIZED VIEW IF NOT EXISTS `mv_x` TO `example`\nAS\nSELECT 1');
  });

  it('refuses what it cannot translate rather than dropping it', () => {
    expect(() => parseDatasourceSource(`${SOURCE}\nFORWARD_QUERY >\n    SELECT 1\n`, 'example')).toThrow(/unknown block FORWARD_QUERY/);
    expect(() => parseDatasourceSource(SOURCE.replace('ENGINE_VER', 'ENGINE_IS_DELETED'), 'example')).toThrow(/unknown directive/);
    expect(() => tableDdl(parseDatasourceSource(SOURCE.replace('`json:$.n`', '`json:$.meta.n`'), 'example'))).toThrow(/JSON path/);
    expect(() => tableDdl(parseDatasourceSource(SOURCE.replace('"ReplacingMergeTree"', '"CollapsingMergeTree"'), 'example'))).toThrow(/no ClickHouse translation/);
  });

  it('puts every table before the views that write into it', () => {
    const firstView = CLICKHOUSE_SCHEMA.findIndex((o) => o.kind === 'view');
    expect(CLICKHOUSE_SCHEMA.slice(firstView).every((o) => o.kind === 'view')).toBe(true);
    expect(CLICKHOUSE_SCHEMA.filter((o) => o.kind === 'table').length).toBeGreaterThan(40);
  });
});

describe('migrateClickHouse', () => {
  const table: SchemaObject = {
    kind: 'table', name: 't', columns: [{ name: 'a', type: 'UInt32' }, { name: 'b', type: 'String', default: "''" }],
    sortingKey: 'a', create: 'CREATE TABLE IF NOT EXISTS `t`\n(\n    `a` UInt32,\n    `b` String DEFAULT \'\'\n)\nENGINE = MergeTree\nORDER BY (a)', hash: 'h1',
  };
  const view: SchemaObject = { kind: 'view', name: 'mv', target: 't', create: 'CREATE MATERIALIZED VIEW IF NOT EXISTS `mv` TO `t`\nAS\nSELECT 1 AS a', hash: 'v1' };
  let live: { tables: object[]; columns: object[]; applied: object[] };
  const sent: string[] = [];

  beforeEach(() => {
    sent.length = 0;
    live = { tables: [], columns: [], applied: [] };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const query = new URL(url).searchParams.get('query');
      const sql = query ?? String(init.body);
      sent.push(query ? `${query} ${String(init.body)}` : sql);
      const data = sql.startsWith('SELECT timezone()') ? [{ tz: 'UTC' }]
        : sql.includes('FROM `_orchly_schema`') ? live.applied
          : sql.includes('FROM system.tables') ? live.tables
            : sql.includes('FROM system.columns') ? live.columns : null;
      return new Response(data ? JSON.stringify({ meta: [], data }) : '', { status: 200 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const config = { url: 'http://ch:8123', database: 'orchly' };
  const ddl = () => sent.filter((s) => /^(CREATE|ALTER|DROP)/.test(s));

  it('creates every object on an empty database and records it', async () => {
    const r = await migrateClickHouse({ config, schema: [table, view], env: {}, createDatabase: true });
    expect(r).toMatchObject({ created: ['t', 'mv'], manual: [] });
    expect(ddl()).toEqual([
      'CREATE DATABASE IF NOT EXISTS `orchly`',
      expect.stringMatching(/^CREATE TABLE IF NOT EXISTS `_orchly_schema`/),
      table.create,
      view.create,
    ]);
    expect(sent.filter((s) => s.startsWith('INSERT INTO `_orchly_schema`'))).toHaveLength(2);
  });

  it('skips what is recorded with the same hash', async () => {
    live.tables = [{ name: 't', engine: 'MergeTree', sorting_key: 'a', partition_key: '' }, { name: 'mv', engine: 'MaterializedView', sorting_key: '', partition_key: '' }];
    live.applied = [{ object: 't', latest: 'h1' }, { object: 'mv', latest: 'v1' }];
    const r = await migrateClickHouse({ config, schema: [table, view], env: {} });
    expect(r).toMatchObject({ created: [], altered: [], recreated: [], unchanged: ['t', 'mv'] });
    expect(ddl()).toHaveLength(1);
  });

  it('adds a new column in place and recreates a changed view', async () => {
    live.tables = [{ name: 't', engine: 'MergeTree', sorting_key: 'a', partition_key: '' }, { name: 'mv', engine: 'MaterializedView', sorting_key: '', partition_key: '' }];
    live.columns = [{ table: 't', name: 'a', type: 'UInt32' }];
    live.applied = [{ object: 't', latest: 'old' }, { object: 'mv', latest: 'old' }];
    const r = await migrateClickHouse({ config, schema: [table, view], env: {} });
    expect(r).toMatchObject({ altered: ['t'], recreated: ['mv'], manual: [] });
    expect(ddl()).toContain("ALTER TABLE `t` ADD COLUMN IF NOT EXISTS `b` String DEFAULT '' AFTER `a`");
    expect(ddl()).toContain('DROP VIEW IF EXISTS `mv`');
  });

  it('leaves a type or sorting-key change to a person and does not record it', async () => {
    live.tables = [{ name: 't', engine: 'MergeTree', sorting_key: 'b', partition_key: '' }];
    live.columns = [{ table: 't', name: 'a', type: 'UInt64' }, { table: 't', name: 'b', type: 'String' }];
    const r = await migrateClickHouse({ config, schema: [table], env: {} });
    expect(r.manual).toEqual(['t: sorting key is (b), the schema says (a)', 't.a: type is UInt64, the schema says UInt32']);
    expect(sent.some((s) => s.startsWith('INSERT INTO `_orchly_schema`'))).toBe(false);
    expect(ddl().some((s) => s.startsWith('ALTER'))).toBe(false);
  });

  it('refuses a server that is not on UTC', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ tz: 'Europe/Berlin' }] }), { status: 200 })));
    await expect(migrateClickHouse({ config, schema: [table], env: {} })).rejects.toThrow(/UTC/);
  });
});
