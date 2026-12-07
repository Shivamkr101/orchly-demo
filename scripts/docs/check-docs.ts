/**
 * Checks that the names the docs mention exist: file paths, API routes, Postgres tables, views,
 * functions and columns, Tinybird datasources and pipes, Inngest function ids and env vars.
 * Docs drift quietly; this makes a stale name fail loudly.
 *
 * Public docs (docs/) are checked against the public tree only, so they never describe paid code or
 * Orchly Cloud operations; paid docs (ee/docs/) against the whole repository.
 *
 *   npx tsx scripts/docs/check-docs.ts          # report
 *   npx tsx scripts/docs/check-docs.ts --strict # exit 1 on unknown names
 */
import fs from 'node:fs';
import path from 'node:path';
import { publicPathFilter } from '../lib/public-paths.mjs';

const ROOT = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const onDisk = (p: string) => fs.existsSync(path.join(ROOT, p));

function walkAll(dir: string, out: string[] = []): string[] {
  if (!onDisk(dir)) return out;
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', '.next', '.git'].includes(e.name)) walkAll(p, out);
    } else out.push(p);
  }
  return out;
}

type Names = ReturnType<typeof knownNames>;

/** Every name the docs may mention, from the files `included` admits. */
function knownNames(included: (file: string) => boolean) {
  const exists = (p: string) => onDisk(p) && included(p);
  const walk = (dir: string) => walkAll(dir).filter(included);
  const dbTypes = read('src/types/database.ts');
  const section = (name: string) => {
    const start = dbTypes.indexOf(`    ${name}: {`);
    if (start < 0) return '';
    const next = dbTypes.slice(start + 1).search(/\n {4}[A-Z][a-zA-Z]+: \{/);
    return next < 0 ? dbTypes.slice(start) : dbTypes.slice(start, start + 1 + next);
  };
  const namesIn = (block: string) => new Set([...block.matchAll(/^ {6}([a-z_][a-z0-9_]*): \{/gm)].map((m) => m[1]));
  const tables = namesIn(section('Tables'));
  const views = namesIn(section('Views'));
  const functions = namesIn(section('Functions'));
  const columns = new Set([...dbTypes.matchAll(/^ {10}([a-z_][a-z0-9_]*)\??:/gm)].map((m) => m[1]));

  const migrations = walk('supabase/migrations').map(read).join('\n');
  const sqlNames = new Set([...migrations.matchAll(/\b(?:create|alter)\s+(?:or replace\s+)?(?:function|procedure|table|view|materialized view|type|trigger|index)\s+(?:if not exists\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)/gi)].map((m) => m[1].toLowerCase()));
  // Renamed objects keep their new name: `alter function x() rename to y`.
  for (const m of migrations.matchAll(/\brename to\s+"?([a-z_][a-z0-9_]*)/gi)) sqlNames.add(m[1].toLowerCase());
  const cronJobs = new Set([...migrations.matchAll(/cron\.schedule\(\s*'([^']+)'/g)].map((m) => m[1]));

  const tbFiles = walk('tinybird').filter((f) => /\.(datasource|pipe)$/.test(f));
  const tinybird = new Set(tbFiles.map((f) => path.basename(f).replace(/\.(datasource|pipe)$/, '')));

  const src = [...walk('src'), ...walk('ee')].filter((f) => /\.(ts|tsx)$/.test(f));
  const srcText = src.map(read).join('\n');
  const repoFiles = [...src, ...walk('scripts'), ...walk('supabase'), ...walk('wordpress-plugin')];
  // Build and deploy config (the Docker stack, the Worker, Next itself, the npm scripts) names
  // services, flags, bindings and variables that docs refer to as well.
  const configText = [
    'Dockerfile', 'docker/compose.yaml', 'docker/.env.example', 'scripts/docker/entrypoint.sh',
    'wrangler.jsonc', 'open-next.config.ts', 'next.config.js', 'package.json', 'packages/create-orchly/package.json',
  ].filter(exists).map(read).join('\n');
  const inngestIds = new Set([...srcText.matchAll(/\bid:\s*['"]([a-z0-9-]+)['"]/g)].map((m) => m[1]));
  const inngestEvents = new Set([...srcText.matchAll(/\b(?:event|name):\s*['"]([a-z0-9-]+\/[a-z0-9.\-/]+)['"]/g)].map((m) => m[1]));
  const envNames = new Set([
    ...[...srcText.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]),
    ...['.env.example', 'ee/.env.example'].filter(exists).flatMap((f) => [...read(f).matchAll(/^#? ?([A-Z0-9_]+)=/gm)].map((m) => m[1])),
    ...[...walk('supabase/functions').map(read).join('\n').matchAll(/Deno\.env\.get\('([A-Z0-9_]+)'\)/g)].map((m) => m[1]),
  ]);
  const apiRoutes = new Set(
    // A paid route keeps its URL through a route.ee.ts entry file.
    walk('src/app').filter((f) => /\/route(\.ee)?\.ts$/.test(f)).map((f) => f.replace(/^src\/app/, '').replace(/\/route(\.ee)?\.ts$/, '') || '/'),
  );
  const pageRoutes = new Set(
    walk('src/app').filter((f) => /\/page(\.ee)?\.tsx$/.test(f)).map((f) => f.replace(/^src\/app/, '').replace(/\/page(\.ee)?\.tsx$/, '') || '/'),
  );

  // Names that live outside this repo: Postgres built-ins, npm packages, planned env vars.
  const EXTERNAL = new Set([
    'pg_dump', 'pg_restore', 'pg_repack', 'n_live_tup', 'statement_timeout', 'pg_size_pretty', 'pg_total_relation_size',
    'pg_stat_user_tables', 'pg_extension', 'POSTHOG_API_KEY', 'POSTHOG_PROJECT_ID', 'zod/v4', 'undo-redo',
    'eslint-plugin-react', 'eslint-plugin-import', 'eslint-plugin-jsx-a11y', 'typescript-eslint',
    // Settings of self-hosted Supabase and Inngest (docs/platform/self-hosting-docker.md).
    'SITE_URL', 'ADDITIONAL_REDIRECT_URLS', 'POOLER_TENANT_ID', 'POSTGRES_PASSWORD', 'INNGEST_POSTGRES_URI', 'INNGEST_REDIS_URI',
  ]);
  // Vercel cron paths (/api/cron/<name>) count as ids.
  const vercelCrons = new Set([...(exists('vercel.json') ? read('vercel.json') : '').matchAll(/"path":\s*"\/api\/cron\/([a-z0-9-]+)"/g)].map((m) => m[1]));
  const packageNames = new Set(Object.keys({ ...JSON.parse(read('package.json')).dependencies, ...JSON.parse(read('package.json')).devDependencies }));
  const isExternal = (t: string) => EXTERNAL.has(t) || packageNames.has(t) || [...packageNames].some((p) => p.endsWith(`/${t}`) || p.endsWith(`-${t}`));
  return {
    exists, tables, views, functions, columns, migrations, sqlNames, cronJobs, tinybird, srcText, repoFiles, configText,
    inngestIds, inngestEvents, envNames, apiRoutes, pageRoutes, vercelCrons, isExternal,
  };
}

// ---------- helpers ----------
const routeMatches = (route: string, set: Set<string>) => {
  const clean = route.split('?')[0].replace(/\/$/, '');
  const parts = clean.split('/');
  for (const r of set) {
    let rp = r.split('/');
    // An optional catch-all ([[...x]]) also matches the route with no segments after it.
    if (/^\[\[\.\.\..+\]\]$/.test(rp[rp.length - 1]) && parts.length === rp.length - 1) rp = rp.slice(0, -1);
    if (rp.length !== parts.length) continue;
    if (rp.every((seg, i) => seg === parts[i] || /^\[.+\]$/.test(seg) || /^[:{<[].*/.test(parts[i]) || parts[i] === '*')) return true;
  }
  return false;
};
const fileExists = (n: Names, p: string) => {
  const clean = p.replace(/[`*]/g, '').replace(/:\d+(-\d+)?$/, '').replace(/\/$/, '');
  if (n.exists(clean)) return true;
  if (clean.includes('*') || clean.includes('{')) return true; // globs and brace lists are not checked
  return false;
};

type Finding = { doc: string; kind: string; name: string };
const unknown: Finding[] = [];
let checked = 0;

const isPublic = publicPathFilter(ROOT);
const publicNames = knownNames(isPublic);
const allNames = knownNames(() => true);
const docs = [...walkAll('docs'), ...walkAll('ee/docs')].filter((f) => f.endsWith('.md'));
for (const doc of docs) {
  const text = read(doc);
  const n = isPublic(doc) ? publicNames : allNames;
  const tokens = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
  for (const raw of tokens) {
    for (const token of raw.split(/[\s,()]+/).filter(Boolean)) {
      const t = token.replace(/[.;:]+$/, '');
      if (n.isExternal(t)) continue;
      if (/^(src|ee|scripts|supabase|tinybird|docs|services|packages|wordpress-plugin|wordpress-plugin-dev|public|docker|\.github)\//.test(t)) {
        checked++;
        if (!fileExists(n, t)) unknown.push({ doc, kind: 'path', name: t });
      } else if (/^\/api\//.test(t)) {
        checked++;
        if (!routeMatches(t, n.apiRoutes)) unknown.push({ doc, kind: 'api route', name: t });
      } else if (/^\/\[?workspaceSlug\]?\//.test(t) || /^\/(admin|share|settings|signin|signup|auth|auth-callback|accept-invitation)(\/|$)/.test(t)) {
        checked++;
        if (!routeMatches(t.replace(/^\/workspaceSlug/, '/[workspaceSlug]'), n.pageRoutes) && !routeMatches(t, n.apiRoutes)) unknown.push({ doc, kind: 'page route', name: t });
      } else if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(t)) {
        checked++;
        if (!n.envNames.has(t) && !n.srcText.includes(t) && !n.configText.includes(t)) unknown.push({ doc, kind: 'env/const', name: t });
      } else if (/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(t)) {
        checked++;
        const known = n.tables.has(t) || n.views.has(t) || n.functions.has(t) || n.columns.has(t) || n.sqlNames.has(t) || n.tinybird.has(t) || n.cronJobs.has(t) || n.srcText.includes(t) || n.configText.includes(t);
        if (!known) unknown.push({ doc, kind: 'db/tinybird name', name: t });
      } else if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(t) && !t.includes('/')) {
        // kebab ids: Inngest function ids, cron jobs, edge functions, buckets
        checked++;
        const known = n.inngestIds.has(t) || n.vercelCrons.has(t) || n.cronJobs.has(t) || n.exists(`supabase/functions/${t}`) || n.srcText.includes(`'${t}'`) || n.srcText.includes(`"${t}"`) || n.migrations.includes(`'${t}'`) || n.configText.includes(t);
        if (!known) unknown.push({ doc, kind: 'id', name: t });
      } else if (/^[\w.-]+\/[\w./-]+\.(ts|tsx|js|mjs|sql|php)$/.test(t) && !t.startsWith(".next/")) {
        // A path relative to the module the doc describes (`run/timers.ts`): some file must end with it.
        checked++;
        if (!n.repoFiles.some((f) => f.endsWith(`/${t}`))) unknown.push({ doc, kind: 'path', name: t });
      } else if (/^[a-z0-9-]+\/[a-z0-9.\-/]+$/.test(t) && !t.includes('.md')) {
        checked++;
        if (!n.inngestEvents.has(t) && !n.srcText.includes(t)) unknown.push({ doc, kind: 'event', name: t });
      }
    }
  }
}

const byDoc = new Map<string, Finding[]>();
for (const f of unknown) byDoc.set(f.doc, [...(byDoc.get(f.doc) ?? []), f]);
console.log(`Checked ${checked} names across ${docs.length} docs; ${unknown.length} not found.`);
for (const [doc, list] of byDoc) {
  console.log(`\n${doc}`);
  for (const f of list) console.log(`  ${f.kind.padEnd(16)} ${f.name}`);
}
if (process.argv.includes('--strict') && unknown.length) process.exit(1);
