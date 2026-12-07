/**
 * Parser for Tinybird .datasource files: columns (type, default, JSON path), engine settings,
 * skipping indexes and tokens. Pure, like pipe-source.ts, so the schema generator and its freshness
 * test share it. Unknown directives throw, so a new Tinybird feature is never silently dropped from
 * the ClickHouse schema.
 */

interface DatasourceColumn {
  name: string;
  /** ClickHouse type as written (`LowCardinality(String)`, `AggregateFunction(sum, UInt32)`). */
  type: string;
  default?: string;
  /** Tinybird's ingest path (`$.workspace_id`, `$.tags[:]`), when the datasource is appended to. */
  jsonPath?: string;
}

interface DatasourceIndex {
  name: string;
  expr: string;
  type: string;
  granularity: number;
}

export interface DatasourceSource {
  name: string;
  columns: DatasourceColumn[];
  engine: string;
  engineVer?: string;
  partitionKey?: string;
  sortingKey?: string;
  ttl?: string;
  settings?: string;
  indexes: DatasourceIndex[];
  tokens: { name: string; scope: string }[];
}

const unquote = (v: string, fail: (m: string) => never) => v.match(/^"(.*)"$/)?.[1] ?? fail(`expected a quoted value, got ${v}`);

function blockLines(lines: string[], start: number): { body: string[]; next: number } {
  const body: string[] = [];
  let i = start;
  for (; i < lines.length && (/^\s/.test(lines[i]) || !lines[i].trim()); i++) body.push(lines[i]);
  return { body, next: i - 1 };
}

function parseColumn(line: string, fail: (m: string) => never): DatasourceColumn {
  const m = line.match(/^`(\w+)`\s+(.+?)\s*,?$/) ?? fail(`cannot parse column: ${line}`);
  let rest = m[2];
  let jsonPath: string | undefined;
  rest = rest.replace(/\s*`json:([^`]+)`/, (_, p: string) => {
    jsonPath = p;
    return '';
  });
  if (/\b(MATERIALIZED|ALIAS|CODEC|EPHEMERAL)\b/.test(rest)) fail(`column ${m[1]} uses ${rest}, which the ClickHouse schema generator does not translate yet`);
  const [type, def] = rest.split(/\s+DEFAULT\s+/);
  return { name: m[1], type: type.trim(), ...(def !== undefined ? { default: def.trim() } : {}), ...(jsonPath ? { jsonPath } : {}) };
}

export function parseDatasourceSource(text: string, name: string): DatasourceSource {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const fail = (m: string): never => {
    throw new Error(`datasources/${name}.datasource: ${m}`);
  };
  const ds: Partial<DatasourceSource> & { columns: DatasourceColumn[]; indexes: DatasourceIndex[]; tokens: DatasourceSource['tokens'] } = {
    name, columns: [], indexes: [], tokens: [],
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\s/.test(line)) fail(`unexpected indented line ${i + 1}`);

    const block = line.match(/^(\w+)\s*>\s*$/);
    if (block) {
      const { body, next } = blockLines(lines, i + 1);
      i = next;
      const items = body.map((l) => l.trim()).filter(Boolean);
      if (block[1] === 'DESCRIPTION') continue;
      if (block[1] === 'SCHEMA') ds.columns = items.map((l) => parseColumn(l, fail));
      else if (block[1] === 'INDEXES') {
        ds.indexes = items.map((l) => {
          const m = l.match(/^(\w+)\s+(.+?)\s+TYPE\s+(.+?)\s+GRANULARITY\s+(\d+)$/) ?? fail(`cannot parse index: ${l}`);
          return { name: m[1], expr: m[2], type: m[3], granularity: Number(m[4]) };
        });
      } else fail(`unknown block ${block[1]}`);
      continue;
    }

    const [, key, rest = ''] = line.match(/^(\w+)\s*(.*)$/) ?? fail(`cannot parse line ${i + 1}`);
    const value = rest.trim();
    switch (key) {
      case 'TOKEN': {
        const m = value.match(/^"([^"]+)"\s+(\w+)$/) ?? fail(`cannot parse TOKEN on line ${i + 1}`);
        ds.tokens.push({ name: m[1], scope: m[2] });
        break;
      }
      case 'ENGINE': ds.engine = unquote(value, fail); break;
      case 'ENGINE_VER': ds.engineVer = unquote(value, fail); break;
      case 'ENGINE_PARTITION_KEY': ds.partitionKey = unquote(value, fail) || undefined; break;
      case 'ENGINE_SORTING_KEY': ds.sortingKey = unquote(value, fail) || undefined; break;
      case 'ENGINE_TTL': ds.ttl = unquote(value, fail) || undefined; break;
      case 'ENGINE_SETTINGS': ds.settings = unquote(value, fail) || undefined; break;
      default:
        fail(`unknown directive ${key}`);
    }
  }
  if (!ds.columns.length) fail('no SCHEMA');
  if (!ds.engine) fail('no ENGINE');
  return ds as DatasourceSource;
}
