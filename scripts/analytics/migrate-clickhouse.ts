// Applies the analytics schema to the ClickHouse server in CLICKHOUSE_URL (Docker self-hosts).
//   npx tsx --env-file=.env.local scripts/analytics/migrate-clickhouse.ts
// Idempotent: safe at every container start. Creates CLICKHOUSE_DATABASE if needed, then every
// table and materialized view missing or changed since the last run (src/lib/analytics/clickhouse-migrate.ts).
// Exits 1 when a change needs a person (a type or sorting-key change on a table that holds data).

import { migrateClickHouse } from '../../src/lib/analytics/clickhouse-migrate';

async function main() {
  const r = await migrateClickHouse({ createDatabase: true });
  const line = (label: string, names: string[]) => names.length && console.log(`${label} (${names.length}): ${names.join(', ')}`);
  line('created', r.created);
  line('altered', r.altered);
  line('recreated views', r.recreated);
  console.log(`unchanged: ${r.unchanged.length}`);
  for (const w of r.warnings) console.warn(`warning: ${w}`);
  if (r.manual.length) {
    console.error(`needs a manual migration (docs/platform/analytics.md):\n  ${r.manual.join('\n  ')}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
