/**
 * Schema health check: a regression net for classes of database bug that stay invisible until
 * someone goes looking.
 *
 *   npx tsx scripts/schema-health.ts            # check against the baseline, exit 1 on regression
 *   npx tsx scripts/schema-health.ts --update   # accept current state as the new baseline
 *
 * Each is one query to detect:
 *
 *   missing_callees  a function calls something that does not exist. It aborts every
 *                    transaction that reaches the call. ALWAYS fails — there is no legitimate reason to have one.
 *   definer_anon     SECURITY DEFINER functions anon can execute, which run with the owner's
 *                    rights for anyone. Baselined; fails when the set GROWS.
 *   open_policies    RLS policies with USING (true) for anon/authenticated, which open the
 *                    table to every caller. Baselined; fails when the set GROWS.
 *   null_blind_policies  an RLS policy comparing a NULLABLE column to auth.uid() with <>, which
 *                    evaluates to NULL and silently matches nothing, so the write it guards
 *                    becomes a no-op that still reports success. The fix is always IS DISTINCT FROM. ALWAYS fails.
 *   uncalled_defs    functions with no caller in the database. Cross-checked against .rpc() calls in
 *                    the repo before reporting, since the caller is usually application code.
 *                    Advisory only — never fails the build.
 *
 * Also checks the reverse of missing_callees: .rpc('name') in the codebase pointing at a function
 * that no longer exists.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

for (const raw of readFileSync('.env.local', 'utf8').split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq === -1) continue;
  const key = line.slice(0, eq).trim();
  let val = line.slice(eq + 1).trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  if (!(key in process.env)) process.env[key] = val;
}

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) {
  console.error('Need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(2);
}

const BASELINE = 'scripts/schema-health.baseline.json';
const SCAN_DIRS = ['src', 'services', 'scripts', 'supabase/functions'];

type Report = {
  generated_at: string;
  all_functions: string[];
  missing_callees: { function: string; calls_missing: string }[];
  definer_anon: string[];
  open_policies: { table: string; policy: string }[];
  null_blind_policies: { table: string; policy: string; column: string }[];
  uncalled_defs: string[];
};

// This file is excluded from its own scan: the doc comment above contains a literal .rpc('name')
// as an example, and without this the check reports its own documentation as a broken call. It did,
// on the first run.
const SELF = 'schema-health.ts';

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.') || name === SELF) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.ts', '.tsx', '.js', '.mjs'].includes(extname(p))) out.push(p);
  }
  return out;
}

async function main() {
  const res = await fetch(`${URL_}/rest/v1/rpc/schema_health`, {
    method: 'POST',
    headers: { apikey: KEY!, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) {
    console.error(`schema_health() failed: ${res.status} ${await res.text()}`);
    process.exit(2);
  }
  const report: Report = await res.json();

  // Every .rpc('name') in the codebase, for both directions of the caller/callee check.
  const rpcCalled = new Set<string>();
  const blob: string[] = [];
  for (const dir of SCAN_DIRS) {
    for (const f of walk(dir)) {
      const txt = readFileSync(f, 'utf8');
      blob.push(txt);
      for (const m of txt.matchAll(/\.rpc\(\s*['"`]([a-z0-9_]+)['"`]/gi)) rpcCalled.add(m[1]);
    }
  }
  const all = blob.join('\n');

  const baseline: Partial<Report> = existsSync(BASELINE)
    ? JSON.parse(readFileSync(BASELINE, 'utf8'))
    : {};

  const failures: string[] = [];
  const warnings: string[] = [];

  // 1. missing callees — never acceptable
  for (const m of report.missing_callees) {
    failures.push(`${m.function}() calls ${m.calls_missing}(), which does not exist`);
  }

  // 2. policies that go NULL instead of matching: never intentional
  for (const p of report.null_blind_policies ?? []) {
    failures.push(
      `${p.table}.${p.policy} compares ${p.column} (nullable) with <> auth.uid(), so it matches nothing when ${p.column} is NULL. Use IS DISTINCT FROM.`,
    );
  }

  // 3. .rpc() pointing at a function that is gone (reverse direction)
  const dbFns = new Set(report.all_functions);
  const knownMissing = [...rpcCalled].filter((name) => !dbFns.has(name)).sort();
  for (const name of knownMissing) {
    failures.push(`.rpc('${name}') is called in the codebase but no such function exists`);
  }

  // 4 & 5. baselined sets, failing only on growth
  const grew = (now: string[], was: string[] | undefined, label: string) => {
    const before = new Set(was ?? []);
    const added = now.filter((x) => !before.has(x));
    if (added.length) failures.push(`${label} grew by ${added.length}: ${added.join(', ')}`);
    const removed = (was ?? []).filter((x) => !now.includes(x));
    if (removed.length) warnings.push(`${label} shrank by ${removed.length} — run --update`);
  };
  grew(report.definer_anon, baseline.definer_anon, 'SECURITY DEFINER functions executable by anon');
  grew(
    report.open_policies.map((p) => `${p.table}.${p.policy}`),
    (baseline.open_policies ?? []).map((p) => `${p.table}.${p.policy}`),
    'Unrestricted RLS policies',
  );

  // advisory: functions with no caller in the DB and none in the repo either
  const trulyUncalled = report.uncalled_defs.filter((fn) => !new RegExp(`\\b${fn}\\b`).test(all));

  if (process.argv.includes('--update')) {
    writeFileSync(BASELINE, JSON.stringify(report, null, 2) + '\n');
    console.log(`Baseline written to ${BASELINE}`);
    return;
  }

  console.log('Schema health');
  console.log(`  missing callees        ${report.missing_callees.length}`);
  console.log(`  definer + anon         ${report.definer_anon.length}`);
  console.log(`  unrestricted policies  ${report.open_policies.length}`);
  console.log(`  null-blind policies    ${(report.null_blind_policies ?? []).length}`);
  console.log(`  no caller anywhere     ${trulyUncalled.length}${trulyUncalled.length ? `  (${trulyUncalled.slice(0, 8).join(', ')}${trulyUncalled.length > 8 ? ', …' : ''})` : ''}`);
  if (knownMissing.length) {
    console.log(`  .rpc() to unknown fn   ${knownMissing.length}  (${knownMissing.join(', ')})`);
  }

  for (const w of warnings) console.log(`\n  note: ${w}`);
  if (failures.length) {
    console.error('\nFAIL');
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('\nOK — no regressions against baseline.');
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
