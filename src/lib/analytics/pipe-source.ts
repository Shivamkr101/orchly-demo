/**
 * Parser for Tinybird .pipe datafiles: the pipe's description and tokens, its nodes (name,
 * description, SQL) and the node-level settings that make it an endpoint, a materialization or a
 * copy. Pure (no fs) so the build script and its freshness test share it; the runtime reads the
 * generated module instead (src/lib/analytics/pipes.generated.ts).
 */

export type PipeFolder = 'endpoints' | 'pipes' | 'materializations' | 'copies';
type PipeKind = 'endpoint' | 'pipe' | 'materialized' | 'copy';

export interface PipeNodeSource {
  name: string;
  description?: string;
  /** The node's SQL, dedented. A templated node starts with `%`. */
  sql: string;
  templated: boolean;
}

export interface PipeSource {
  name: string;
  folder: PipeFolder;
  kind: PipeKind;
  description?: string;
  tokens: { name: string; scope: string }[];
  nodes: PipeNodeSource[];
  /** The node whose result the pipe returns: the one carrying TYPE, else the last. */
  output: string;
  /** Target of a materialization (DATASOURCE) or a copy (TARGET_DATASOURCE). */
  datasource?: string;
  copySchedule?: string;
  copyMode?: string;
  deploymentMethod?: string;
}

function dedent(lines: string[]): string {
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut).replace(/\s+$/, '')).join('\n');
}

/** Parse one .pipe file. Throws on a directive it does not know, so a new one is never ignored. */
export function parsePipeSource(text: string, name: string, folder: PipeFolder): PipeSource {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const fail = (m: string): never => {
    throw new Error(`${folder}/${name}.pipe: ${m}`);
  };
  const pipe: Omit<PipeSource, 'kind' | 'output'> & { kind?: PipeKind; output?: string } = { name, folder, tokens: [], nodes: [] };
  let node: (PipeNodeSource & { sqlSet?: boolean }) | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\s/.test(line)) fail(`unexpected indented line ${i + 1}`);

    const block = line.match(/^(\w+)\s*>\s*$/);
    if (block) {
      const body: string[] = [];
      for (i++; i < lines.length && (/^\s/.test(lines[i]) || !lines[i].trim()); i++) body.push(lines[i]);
      i--;
      const value = dedent(body);
      if (block[1] === 'DESCRIPTION') {
        if (node) node.description = value;
        else pipe.description = value;
      } else if (block[1] === 'SQL') {
        if (!node) fail('SQL before any NODE');
        else {
          node.sql = value;
          node.templated = value.trimStart().startsWith('%');
          node.sqlSet = true;
        }
      } else fail(`unknown block ${block[1]}`);
      continue;
    }

    const [, key, rest = ''] = line.match(/^(\w+)\s*(.*)$/) ?? fail(`cannot parse line ${i + 1}`);
    const value = rest.trim();
    switch (key) {
      case 'NODE':
        node = { name: value, sql: '', templated: false };
        pipe.nodes.push(node);
        break;
      case 'TOKEN': {
        const m = value.match(/^"([^"]+)"\s+(\w+)$/) ?? fail(`cannot parse TOKEN on line ${i + 1}`);
        pipe.tokens.push({ name: m[1], scope: m[2] });
        break;
      }
      case 'TYPE': {
        const kinds: Record<string, PipeKind> = { endpoint: 'endpoint', materialized: 'materialized', copy: 'copy' };
        pipe.kind = kinds[value.toLowerCase()] ?? fail(`unknown TYPE ${value}`);
        if (node) pipe.output = node.name;
        break;
      }
      case 'DATASOURCE':
      case 'TARGET_DATASOURCE':
        pipe.datasource = value;
        break;
      case 'COPY_SCHEDULE':
        pipe.copySchedule = value;
        break;
      case 'COPY_MODE':
        pipe.copyMode = value;
        break;
      case 'DEPLOYMENT_METHOD':
        pipe.deploymentMethod = value;
        break;
      default:
        fail(`unknown directive ${key}`);
    }
  }

  if (!pipe.nodes.length) fail('no nodes');
  for (const n of pipe.nodes) {
    if (!n.sql.trim()) fail(`node ${n.name} has no SQL`);
    delete (n as { sqlSet?: boolean }).sqlSet;
  }
  return {
    ...pipe,
    kind: pipe.kind ?? 'pipe',
    output: pipe.output ?? pipe.nodes[pipe.nodes.length - 1].name,
  };
}

/** The template source of a node: its SQL without the leading `%`. */
export function nodeTemplate(node: PipeNodeSource): string {
  const s = node.sql.trim();
  return node.templated ? s.slice(1) : s;
}
