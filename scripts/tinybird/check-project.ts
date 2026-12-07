// Static checks on the Tinybird project, no token and no network, so CI can run them on every push.
//   node scripts/tinybird/check-project.ts          (Node 24 runs the TypeScript directly)
//
// What `tb --cloud deploy --check` would also catch needs a token; this catches the mistakes that have
// actually reached review or a failed deploy, from the files alone:
//   - an endpoint without the `dashboard_read` token, or without a required workspace_id param
//     (the one static read token sees every workspace; workspace_id is the only tenant boundary);
//   - a datasource the app appends to that does not declare the `app_ingest` token (the scoped ingest
//     token then cannot write to it, and ingest fails at runtime, not at deploy);
//   - a pipe that reads a datasource or pipe that no longer exists (a removed object still named in a
//     FROM fails the whole deploy);
//   - a copy or materialization whose TARGET_DATASOURCE is missing, and duplicate names.
// Self-contained on purpose (node: imports only) so Node can run it without a build step.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TbFile {
  name: string;
  kind: 'datasource' | 'pipe';
  /** Folder under tinybird/: datasources, endpoints, pipes, copies, materializations. */
  folder: string;
  rel: string;
  source: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p);
    return /\.(pipe|datasource)$/.test(e.name) ? [p] : [];
  });
}

export function loadProject(tbRoot: string): TbFile[] {
  return walk(tbRoot).map((p) => ({
    name: path.basename(p).replace(/\.(pipe|datasource)$/, ''),
    kind: p.endsWith('.datasource') ? 'datasource' : 'pipe',
    folder: path.relative(tbRoot, p).split(path.sep)[0],
    rel: path.relative(tbRoot, p),
    source: readFileSync(p, 'utf8'),
  }));
}

/** The SQL of each node: the indented block after `SQL >`. */
export function sqlBlocks(source: string): string[] {
  const out: string[] = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/^SQL\s*>\s*$/.test(lines[i])) continue;
    const block: string[] = [];
    for (i++; i < lines.length && (lines[i].startsWith(' ') || lines[i].startsWith('\t') || lines[i].trim() === ''); i++) block.push(lines[i]);
    i--;
    out.push(block.join('\n'));
  }
  return out;
}

export function nodeNames(source: string): string[] {
  return [...source.matchAll(/^NODE\s+(\w+)/gm)].map((m) => m[1]);
}

/** Names a SQL block reads: FROM / JOIN targets and {{table('x')}}, minus subqueries and table functions. */
export function referencedNames(sql: string): string[] {
  const names = new Set<string>();
  for (const m of sql.matchAll(/table\(\s*'(\w+)'\s*\)/g)) names.add(m[1]);
  const plain = sql
    .replace(/--[^\n]*/g, '')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/\{\{[\s\S]*?\}\}/g, ' __tpl__ ')
    .replace(/\{%[\s\S]*?%\}/g, ' ');
  // A template branch can leave `FULL OUTER JOIN  LEFT JOIN x`: skip join keywords, keep x.
  const KEYWORDS = new Set(['left', 'right', 'inner', 'outer', 'full', 'cross', 'any', 'all', 'array', 'global', 'semi', 'anti', 'asof', 'paste', 'select']);
  const ctes = new Set([...plain.matchAll(/\b(\w+)\s+AS\s*\(/gi)].map((m) => m[1].toLowerCase()));
  for (const m of plain.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_][\w.]*)(\s*\()?/gi)) {
    const [, name, call] = m;
    if (call || name === '__tpl__' || KEYWORDS.has(name.toLowerCase()) || ctes.has(name.toLowerCase())) continue;
    names.add(name);
  }
  return [...names];
}

export function checkProject(tbRoot: string, srcRoot: string): string[] {
  const files = loadProject(tbRoot);
  const errors: string[] = [];
  const byName = new Map<string, TbFile[]>();
  for (const f of files) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
  for (const [name, fs] of byName) if (fs.length > 1) errors.push(`${name}: defined more than once (${fs.map((f) => f.rel).join(', ')})`);

  const datasources = new Set(files.filter((f) => f.kind === 'datasource').map((f) => f.name));
  const pipes = new Set(files.filter((f) => f.kind === 'pipe').map((f) => f.name));

  for (const f of files.filter((x) => x.kind === 'pipe')) {
    const isEndpoint = /^TYPE\s+endpoint\s*$/im.test(f.source);
    if (isEndpoint) {
      if (!/^TOKEN\s+"dashboard_read"\s+READ\s*$/m.test(f.source)) errors.push(`${f.rel}: endpoint without TOKEN "dashboard_read" READ`);
      if (!/\{\{\s*String\(\s*workspace_id\s*,[^}]*required\s*=\s*True[^}]*\)\s*\}\}/.test(f.source)) errors.push(`${f.rel}: endpoint without a required workspace_id param`);
    }
    // Copies name their target TARGET_DATASOURCE, materializations DATASOURCE.
    const target = f.source.match(/^(?:TARGET_)?DATASOURCE\s+(\w+)/m)?.[1];
    if (target && !datasources.has(target)) errors.push(`${f.rel}: target datasource ${target} does not exist`);
    if (/^TYPE\s+(COPY|MATERIALIZED)\s*$/im.test(f.source) && !target) errors.push(`${f.rel}: copy or materialization without a target datasource`);

    const nodes = new Set(nodeNames(f.source));
    for (const sql of sqlBlocks(f.source)) {
      for (const ref of referencedNames(sql)) {
        if (datasources.has(ref) || pipes.has(ref) || nodes.has(ref)) continue;
        errors.push(`${f.rel}: reads ${ref}, which is not a datasource, a pipe or a node of this pipe`);
      }
    }
  }

  // Datasources the app appends to, from the literal first argument of the ingest helpers.
  const ingested = new Map<string, string>();
  const scan = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && e.name !== '__tests__') scan(p);
      } else if (/\.(ts|tsx)$/.test(e.name)) {
        const src = readFileSync(p, 'utf8');
        for (const m of src.matchAll(/\b(?:ingest|ingestForCommit|assertIngest)(?:<[^>()]*>)?\(\s*'(\w+)'/g)) ingested.set(m[1], path.relative(path.dirname(srcRoot), p));
      }
    }
  };
  scan(srcRoot);
  for (const [ds, where] of ingested) {
    const f = byName.get(ds)?.find((x) => x.kind === 'datasource');
    if (!f) errors.push(`${where}: appends to ${ds}, which has no .datasource file`);
    else if (!/^TOKEN\s+"app_ingest"\s+APPEND\s*$/m.test(f.source)) errors.push(`${f.rel}: the app appends to it (${where}) but it does not declare TOKEN "app_ingest" APPEND`);
  }

  return errors;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const errors = checkProject(path.join(repo, 'tinybird'), path.join(repo, 'src'));
  const count = loadProject(path.join(repo, 'tinybird')).length;
  if (errors.length) {
    console.error(`Tinybird project check: ${errors.length} problem(s) in ${count} files\n  ${errors.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`Tinybird project check: ${count} files OK`);
}
