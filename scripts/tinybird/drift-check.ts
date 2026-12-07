// Drift between the live Tinybird workspace and tinybird/ in the repo.
//   node scripts/tinybird/drift-check.ts            (reads TINYBIRD_HOST + TINYBIRD_ADMIN_TOKEN from
//                                                    the environment, else from .env.local)
//
// Lists live pipes (/v0/pipes) and datasources (/v0/datasources) and diffs them against the files.
// Read-only: two GETs. Exit 1 when anything differs, so it can gate a job that has the token.
//
// Why: a deployed object missing from the repo makes the next `tb --cloud deploy` try to delete it
// (and every --check fails until it is pulled back), and a repo file
// never deployed means the app may call an endpoint that is not there. Both are invisible in review.
// Also reports a pipe whose type differs (endpoint, copy, materialized) between repo and live.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Kind = 'datasource' | 'endpoint' | 'copy' | 'materialized' | 'pipe';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function env(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const file = path.join(REPO, '.env.local');
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^"(.*)"$/, '$1');
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(pipe|datasource)$/.test(e.name) ? [p] : [];
  });
}

export function repoObjects(tbRoot: string): Map<string, Kind> {
  const out = new Map<string, Kind>();
  for (const p of walk(tbRoot)) {
    const name = path.basename(p).replace(/\.(pipe|datasource)$/, '');
    if (p.endsWith('.datasource')) { out.set(name, 'datasource'); continue; }
    const type = readFileSync(p, 'utf8').match(/^TYPE\s+(\w+)/im)?.[1]?.toLowerCase();
    out.set(name, type === 'endpoint' ? 'endpoint' : type === 'copy' ? 'copy' : type === 'materialized' ? 'materialized' : 'pipe');
  }
  return out;
}

/** Live pipe type from the /v0/pipes payload (field names differ a little across API versions). */
export function livePipeKind(p: { type?: string; endpoint?: unknown; copy_node?: unknown; materialized?: unknown }): Kind {
  const t = String(p.type ?? '').toLowerCase();
  if (t === 'endpoint' || p.endpoint) return 'endpoint';
  if (t === 'copy' || p.copy_node) return 'copy';
  if (t === 'materialized' || p.materialized) return 'materialized';
  return 'pipe';
}

export function diffObjects(repo: Map<string, Kind>, live: Map<string, Kind>): string[] {
  const out: string[] = [];
  for (const [name, kind] of live) {
    if (!repo.has(name)) out.push(`live only:  ${kind} ${name} (the next deploy would try to delete it)`);
    else if (repo.get(name) !== kind && !(kind === 'pipe' || repo.get(name) === 'pipe')) out.push(`type differs: ${name} is ${repo.get(name)} in the repo, ${kind} live`);
  }
  for (const [name, kind] of repo) if (!live.has(name)) out.push(`repo only:  ${kind} ${name} (not deployed yet)`);
  return out.sort();
}

async function main() {
  const host = env('TINYBIRD_HOST');
  if (!host) {
    console.error('TINYBIRD_HOST is not set (environment or .env.local)');
    process.exit(2);
  }
  const token = env('TINYBIRD_ADMIN_TOKEN');
  if (!token) {
    console.error('TINYBIRD_ADMIN_TOKEN is not set (environment or .env.local)');
    process.exit(2);
  }
  const get = async (p: string) => {
    const res = await fetch(`${host}${p}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`${p}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  const [pipes, dss] = await Promise.all([get('/v0/pipes?attrs=name,type,endpoint,copy_node'), get('/v0/datasources?attrs=name')]);
  const live = new Map<string, Kind>();
  for (const d of (dss.datasources ?? []) as { name: string }[]) live.set(d.name, 'datasource');
  for (const p of (pipes.pipes ?? []) as { name: string; type?: string; endpoint?: unknown; copy_node?: unknown }[]) live.set(p.name, livePipeKind(p));

  const repo = repoObjects(path.join(REPO, 'tinybird'));
  const diff = diffObjects(repo, live);
  if (diff.length) {
    console.log(`Tinybird drift: ${diff.length} difference(s) between ${host} and tinybird/\n  ${diff.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`Tinybird drift: none (${repo.size} objects)`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
