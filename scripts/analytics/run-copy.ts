// Runs one Tinybird copy pipe against the ClickHouse server in CLICKHOUSE_URL, on demand: the
// backfills that Tinybird runs with `tb copy run`, or a scheduled copy outside its schedule.
//   npx tsx --env-file=.env.local scripts/analytics/run-copy.ts page_daily_copy from_date=2026-01-01 to_date=2026-03-31

import { runCopy } from '../../src/lib/analytics/copies';

async function main() {
  const [name, ...rest] = process.argv.slice(2);
  if (!name) throw new Error('usage: run-copy.ts <copy pipe> [param=value ...]');
  const params = Object.fromEntries(rest.map((kv) => {
    const i = kv.indexOf('=');
    if (i < 1) throw new Error(`expected param=value, got ${kv}`);
    return [kv.slice(0, i), kv.slice(i + 1)];
  }));
  const out = await runCopy(name, params);
  console.log(`${out.copy}: ${out.mode} into ${out.target} (${out.columns} columns)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
