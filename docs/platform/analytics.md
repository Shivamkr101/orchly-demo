# Analytics store: Tinybird or ClickHouse

Every analytics read and write goes through one adapter (`src/lib/analytics/adapter.ts`), with two
backends:

| | Tinybird | ClickHouse |
|---|---|---|
| Used by | Vercel and Cloudflare installs, Orchly Cloud | Docker self-hosts |
| Selected when | `CLICKHOUSE_URL` is unset | `CLICKHOUSE_URL` is set |
| Env | `TINYBIRD_HOST`, `TINYBIRD_READ_TOKEN`, `TINYBIRD_INGEST_TOKEN` (required), `TINYBIRD_DELETE_TOKEN` | `CLICKHOUSE_URL` (required), `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE` |
| Endpoint reads | Tinybird runs the pipe (`/v0/pipes/<name>.json`) | `renderPipe()` renders it to one SELECT, run over HTTP with `FORMAT JSON` |
| Ingest | Events API, NDJSON | `INSERT INTO <ds> FORMAT JSONEachRow` |
| Deletes | delete job, count first, shared slots, wait for the job | count first, then a synchronous lightweight `DELETE` (a mutation where that is refused) |
| Copy pipes | Tinybird's own `COPY_SCHEDULE` | Inngest cron jobs (`src/inngest/analytics-copies.ts`) |
| Schema | `tb --cloud deploy` from `tinybird/` | `scripts/analytics/migrate-clickhouse.ts` from the generated schema |

`src/lib/env.ts` requires Tinybird's variables only without `CLICKHOUSE_URL`, and ClickHouse's only
with it. Nothing has a hard-coded production default: `TINYBIRD_HOST` must be set.

Application code reads with `queryPipe` / `queryEndpoint` and writes with `ingest` / `deleteRows`
from `src/lib/analytics/write.ts`. Nothing outside `src/lib/analytics` and the Tinybird client in
`src/lib/tinybird` talks to either store.

## Running on ClickHouse

1. A ClickHouse server running in UTC (the migration refuses another time zone, as every date in the
   pipes assumes UTC). CI tests the current LTS line, 26.8.
2. Set `CLICKHOUSE_URL` (the HTTP interface, e.g. `http://clickhouse:8123`) and the credentials.
3. Apply the schema, at install and at every container start before the app:
   `npx tsx scripts/analytics/migrate-clickhouse.ts`. It is idempotent.
4. Run Inngest: the scheduled copy pipes (today `page_daily_copy`, hourly, which builds Pages'
   `page_daily`) only run as Inngest jobs here. Any copy can also run on demand:
   `npx tsx scripts/analytics/run-copy.ts <copy> [param=value ...]`.

Differences that follow from the engine: an insert is all or nothing (a bad row fails the request
instead of being quarantined), a delete is done when the call returns (no delete-job queue, so no
slots), and there is no Events API deduplication of repeated payloads.

## The generated schema

`npx tsx scripts/analytics/build-pipes.ts` (run after editing any `.pipe` or `.datasource`) writes
`src/lib/analytics/clickhouse-schema.generated.ts`, and
`src/lib/analytics/__tests__/pipes-generated.test.ts` fails while it is stale. Translation rules:

| Tinybird | ClickHouse |
|---|---|
| `SCHEMA` column, type, `DEFAULT` | the same column, type and default |
| `` `json:$.col` `` and `` `json:$.col[:]` `` | dropped: JSONEachRow maps keys to columns by name and parses arrays natively. Any other path (a nested key, a rename) fails the generator, since ingest does not rename keys |
| `ENGINE "X"` | `ENGINE = X` for MergeTree, ReplacingMergeTree, SummingMergeTree, AggregatingMergeTree; another engine fails the generator |
| `ENGINE_VER "v"` | `ReplacingMergeTree(v)` |
| `ENGINE_SORTING_KEY` | `ORDER BY (...)`, or `ORDER BY tuple()` when absent |
| `ENGINE_PARTITION_KEY ""` | no `PARTITION BY` |
| `ENGINE_TTL`, `ENGINE_SETTINGS` | `TTL ...`, `SETTINGS ...` |
| `INDEXES` | `INDEX name expr TYPE t GRANULARITY n` in the column list |
| `TOKEN`, `DESCRIPTION` | ignored (ClickHouse grants are not per datasource; see results below) |
| materialization (`TYPE materialized`) | `CREATE MATERIALIZED VIEW ... TO <DATASOURCE> AS <rendered SQL>`, after every table |
| `tinybird/pipes/*` | no object: the renderer inlines them as subqueries |
| copy (`TYPE COPY`) | no object: `runCopy()` renders it and inserts by column name; `COPY_MODE replace` fills a twin table and swaps it in with `EXCHANGE TABLES` |
| column `MATERIALIZED` / `ALIAS` / `CODEC`, `FORWARD_QUERY`, other directives | fail the generator until someone adds a translation |

### Changes after install

The migration records each object's hash in `_orchly_schema` and skips what is unchanged. For a
changed table it only makes additive changes: new columns are added in place with their default
(existing rows read the default) and the TTL is re-applied without rewriting parts. A changed view
is dropped and created again (rows inserted into its source in between are not copied into the
rollup). It never drops or rewrites data:

- a column type, engine, sorting key or partition key change is reported ("needs a manual
  migration") and the script exits 1. The way through is the expand-then-contract rule of
  `CONTRIBUTING.md`: add a new table or column in the `.datasource`, backfill it, move readers, and
  drop the old one in a later release, by hand on ClickHouse;
- a column or table removed from the project is left in place and named in a warning;
- a datasource renamed in Tinybird is, here, a new empty table.

## Saved results

Saved MCP/API results still run in DuckDB, one sandbox per query (`src/lib/results/`), so a query can
only ever see its own workspace's rows. Moving them into the analytics store is on hold until a design
keeps that isolation without relying on a SQL guard alone.

## Tests

- Unit (`npx vitest run`): the adapters' request shapes, the schema generator and migration logic.
- ClickHouse backend (CI job "ClickHouse backend", `tests/clickhouse`): a real server, the schema from
  empty, the fixtures ingested through the adapter, every copy pipe, every endpoint with three
  parameter sets, known answers for a handful, saved-results SQL and deletes. Locally:
  `CLICKHOUSE_URL=http://localhost:8123 CLICKHOUSE_DATABASE=orchly_test npx vitest run --config vitest.clickhouse.config.mts`
  (the database is dropped first, so its name must end in `_test` or `_ci`).
