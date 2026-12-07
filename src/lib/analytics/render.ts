/**
 * Renders a pipe to one ClickHouse SELECT, the way Tinybird runs it: each node's template is
 * rendered with the request's parameters, and every read of another node, or of a pipe from
 * tinybird/pipes, is replaced by that node's SQL as a subquery (`FROM (...) AS name`). Datasource
 * and materialized-view names stay table names. Subqueries rather than a WITH list, because a WITH
 * clause in front of a UNION ALL is not visible to the later SELECTs.
 */
import { PipeParamError, PipeTemplateError } from './errors';
import { toWireParams, type PipeParams } from './params';
import { nodeTemplate } from './pipe-source';
import type { PipeDefinition } from './pipe-types';
import { PIPES } from './pipes.generated';
import { replaceTableRefs } from './sql-refs';
import { parseTemplate, renderTemplate, type TemplateNode } from './template';

/** Every pipe by name: the generated module, or freshly compiled definitions (the schema generator). */
export type PipeSet = Readonly<Record<string, PipeDefinition>>;

const parsed = new WeakMap<PipeDefinition, Map<string, TemplateNode[]>>();

function nodeAst(pipe: PipeDefinition, node: string): TemplateNode[] | null {
  const n = pipe.nodes.find((x) => x.name === node)!;
  if (!n.templated) return null;
  let byNode = parsed.get(pipe);
  if (!byNode) parsed.set(pipe, (byNode = new Map()));
  let ast = byNode.get(node);
  if (!ast) {
    ast = parseTemplate(nodeTemplate(n), pipe.name);
    byNode.set(node, ast);
  }
  return ast;
}

/**
 * Required parameters missing from the request, over the pipe and every pipe it reads. A required
 * parameter with a default is not missing: Tinybird renders the default rather than answering 400.
 */
function missingRequired(pipes: PipeSet, def: PipeDefinition, wire: Record<string, string>, seen = new Set<string>()): string[] {
  if (seen.has(def.name)) return [];
  seen.add(def.name);
  const own = def.params.filter((p) => p.required && p.default === undefined && wire[p.name] === undefined).map((p) => p.name);
  const nested = def.reads.filter((r) => pipes[r]).flatMap((r) => missingRequired(pipes, pipes[r], wire, seen));
  return [...new Set([...own, ...nested])];
}

/**
 * The SQL of `node` in `def` with every node or pipe it reads expanded in place. `memo` keeps one
 * rendering per node (the parameters are the same everywhere), `path` catches cycles.
 */
function expand(pipes: PipeSet, def: PipeDefinition, node: string, wire: Record<string, string>, memo: Map<string, string>, path: string[]): string {
  const key = `${def.name}.${node}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  if (path.includes(key)) throw new PipeTemplateError(def.name, `circular reference: ${[...path, key].join(' -> ')}`);

  const ast = nodeAst(def, node);
  const raw = ast ? renderTemplate(ast, wire, def.name) : nodeTemplate(def.nodes.find((x) => x.name === node)!);
  const nodeNames = new Set(def.nodes.map((x) => x.name));
  const sql = replaceTableRefs(raw, (ref) => {
    let target: { pipe: PipeDefinition; node: string } | null = null;
    if (nodeNames.has(ref.name) && ref.name !== node) target = { pipe: def, node: ref.name };
    else if (pipes[ref.name]?.kind === 'pipe') target = { pipe: pipes[ref.name], node: pipes[ref.name].output };
    else if (pipes[ref.name]) throw new PipeTemplateError(def.name, `reads ${pipes[ref.name].kind} ${ref.name}, which cannot be inlined`);
    if (!target) return undefined;
    const body = expand(pipes, target.pipe, target.node, wire, memo, [...path, key]).trim();
    if (ref.via === 'in') return `(${body})`;
    return ref.aliased ? `(\n${body}\n)` : `(\n${body}\n) AS ${ref.name}`;
  });
  memo.set(key, sql);
  return sql;
}

/**
 * Render pipe `name` with `params` to a single SELECT. Throws PipeParamError for a missing required
 * or badly typed parameter (Tinybird's 400) and PipeTemplateError for a pipe this renderer cannot run.
 */
export function renderPipe(name: string, params: PipeParams, pipes: PipeSet = PIPES): { sql: string } {
  const def = pipes[name];
  if (!def) throw new PipeTemplateError(name, 'no such pipe');
  const wire = toWireParams(params);
  const missing = missingRequired(pipes, def, wire);
  if (missing.length) throw new PipeParamError(name, `Required parameter is not defined: ${missing.join(', ')}`, missing);
  return { sql: expand(pipes, def, def.output, wire, new Map(), []).trim() };
}
