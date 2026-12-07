# Tinybird

Tinybird (ClickHouse) is Orchly's analytics store: everything the product counts, from AI answer events to Search Console facts, AI crawler visits and Site Health snapshots. Postgres holds config, identity and raw answer bodies; every dashboard number is read from a Tinybird endpoint. The project lives in `tinybird/`; `tinybird/README.md` is the short operator summary and stays next to the files.

## Where it lives

- Workspace: Tinybird Forward workspace "Orchly", AWS us-east-1, host `https://api.us-east.aws.tinybird.co` (`TINYBIRD_HOST`).
- Project files: `tinybird/` with `tinybird.config.json`.
- App code: `src/lib/tinybird/` (`client.ts` ingest and tokens, `query.ts` pipe reads and caching, `tenancy.ts`, `commits.ts`, `delete.ts`, `events.ts` typed rows, `publish.ts` AI visibility events, `sql.ts` literal escaping, `prompt-scope-pipes.ts`).
- Scripts: `scripts/tinybird/check-project.ts` (static checks), `scripts/tinybird/drift-check.ts` (repo vs live), `scripts/tinybird/apply-prompt-scope.ts` (generates `scoped_*` pipes).
- Tests: `src/lib/tinybird/__tests__/` (`tenancy.test.ts`, `pipe-params.test.ts`, `prompt-scope-pipes.test.ts`, `commits.test.ts`, `delete.test.ts`, `project-check.test.ts`, `sql.test.ts`).

## Layout

| Folder | Contents |
|---|---|
| `tinybird/datasources/` (39) | Raw facts (`events_*`, `ai_traffic_events`, `gsc_*`, `ga_*`, `bing_*`, `audit_*`, `perception_*`), daily rollups (`rollup_*`, `ai_traffic_daily`, `ai_traffic_page_daily`, `page_daily`), `dim_shopping_products`, `slice_commits` |
| `tinybird/materializations/` | Insert-time MVs (`mv_*`) from raw facts into rollups and `gsc_facts_by_page` |
| `tinybird/pipes/` | `scoped_*_daily`: prompt-scoped twins of the rollups, generated, never hand-edited |
| `tinybird/endpoints/` (~150) | One parameterised endpoint per widget or agent tool |
| `tinybird/copies/` | `page_daily_copy` (hourly), `gsc_facts_by_page_backfill`, `slice_commits_backfill` (on demand) |

Feature docs list the datasources and endpoints each area uses.

## How it works

1. **Ingest.** `ingest()` in `src/lib/tinybird/client.ts` posts NDJSON to the Events API, batched under 8 MB and 10,000 rows, with `TINYBIRD_INGEST_TOKEN`. Every datasource the app appends to declares `TOKEN "app_ingest" APPEND` in its datafile. Rollups are fed only by materializations or copies.
2. **Read.** `queryPipe` (`src/lib/tinybird/query.ts`) calls `/v0/pipes/<name>.json` with `TINYBIRD_READ_TOKEN` (the static `dashboard_read` token), a 12 s timeout (`TINYBIRD_PIPE_TIMEOUT_MS`), POSTing params when the query string gets long (hundreds of `prompt_ids`). Cached variants (`cachedQueryPipe`, `cachedQueryPipeVersioned`, `cachedQueryPipeOrganic`) key results by workspace data version in Upstash.
3. **Tenancy.** `dashboard_read` can read every tenant. Isolation is the `workspace_id` param: every endpoint declares `{{String(workspace_id, ..., required=True)}}`, and `assertWorkspaceScoped` (`src/lib/tinybird/tenancy.ts`) refuses any read without a valid UUID. Routes take the id from the resolved session (`visibilityContext`, workspace resolvers, share-token or plugin lookup), never from the request body. There is no browser-side or JWT read path.
4. **Re-writes without deletes.** GSC and GA4 syncs append a new version (one `ingested_at` per write) and then commit it in `slice_commits`; readers keep only the committed version. See `docs/features/organic-traffic.md` and `tinybird/datasources/slice_commits.datasource`.
5. **Deletes, where still needed** (Site Health crawl slices, single-page re-audit, AI-traffic backfill): `deleteRows` in `src/lib/tinybird/delete.ts` counts first, takes one of `DELETE_SLOTS` = 2 global slots in Upstash (`tb:delete-slots`; Tinybird allows three delete jobs at once), backs off on 429 and waits for the job to finish.
6. **Prompt filters.** Tag, branding and intent filters become a `prompt_ids` param. Each `scoped_*_daily` pipe returns the stored rollup when no `prompt_ids` is given and otherwise computes the same aggregate states live from the raw events of those prompts. They are generated from the MVs (`src/lib/tinybird/prompt-scope-pipes.ts`, run by `apply-prompt-scope.ts`) and `prompt-scope-pipes.test.ts` keeps them identical to their MVs.

## Tokens

| Env var | Token | Used by |
|---|---|---|
| `TINYBIRD_INGEST_TOKEN` | `app_ingest` (APPEND, declared in datafiles) | `ingest()` only |
| `TINYBIRD_READ_TOKEN` | `dashboard_read` (PIPES:READ, declared in every endpoint) | `queryPipe` and the Site Health reader |
| `TINYBIRD_DELETE_TOKEN` | the workspace admin token's value (Forward has no delete-only scope) | delete helpers only |
| `TINYBIRD_ADMIN_TOKEN` | admin | `scripts/` only; application code must not read it |

No fallback between them. `tenancy.test.ts` fails if app code reads the admin token or anything but the delete helpers uses the delete token, `/v0/sql` or the delete API. Values handed to `/v0/sql` or a delete condition go through `src/lib/tinybird/sql.ts` (backslash then quote escaping, UUID validation). Rotation notes: `docs/platform/tinybird-tokens.md`.

## Retention (TTL)

- `events_executions`, `events_mentions`, `events_citations`, `events_fanouts`, `ai_traffic_events`: 760 days.
- `events_product_mentions`: 400 days. `events_shopping_products`, `events_shopping_merchants`: 180 days.
- `audit_url_snapshots`, `audit_issue_instances`: 400 days.
- No TTL: GSC, GA4 and Bing tables (Google serves only 16 months, so history cannot be re-fetched), rollups, `slice_commits`, perception datasources, `events_citation_mentions`, `dim_shopping_products`, `page_daily`.

## Deploy

```
cd tinybird
tb --cloud deploy --check                          # validate against the live workspace
tb --cloud deploy                                  # deploy and promote
tb --cloud deploy --allow-destructive-operations   # only when removing a datasource
```

1. Run `node scripts/tinybird/check-project.ts` and `npx vitest run src/lib/tinybird` locally.
2. Run `node scripts/tinybird/drift-check.ts` (admin token): every live pipe and datasource must exist in `tinybird/`, or the deploy tries to delete it.
3. Order: deploy Tinybird **before** the app when the app starts calling a new endpoint or column; **after** the app when it stops calling one being removed.
4. A new materialization only sees rows inserted after it exists; backfill with a copy pipe.
5. CI (`.github/workflows/tests.yml`, job "Tinybird project") runs `check-project.ts` on every push and, when the TINYBIRD_CI_TOKEN repository secret is set, `tb --cloud deploy --check` with CLI `tinybird==4.6.19`. CI never deploys.

## Things to check

- `node scripts/tinybird/drift-check.ts`: exit 0 means repo and live match.
- Freshness per source (read-only): `tb --cloud sql "SELECT max(event_time) FROM events_executions"`, `... max(visited_at) FROM ai_traffic_events`, `SELECT datasource, max(date) FROM slice_commits GROUP BY datasource`.
- Quarantine: rows Tinybird rejects land in `<name>_quarantine` (one growing means an ingest payload no longer matches its schema; compare `src/lib/tinybird/events.ts` with the datafile).

## Gotchas and decisions

- Never name a template parameter after a Python built-in (`dir` breaks the deploy); `pipe-params.test.ts` guards it.
- Bing tables, `page_daily` and `dim_shopping_products` are ReplacingMergeTree and must be read with FINAL; GSC and GA4 use the `slice_commits` filter instead (+5 to +40 ms vs +150 to +1,500 ms for FINAL).
- Brands are keyed by `brand_id` (a Postgres UUID), never domain; own vs competitor lives only in Postgres.
- Keep Events API payloads matching the datafile schema exactly; unknown or mistyped fields go to quarantine silently.
- A category or grouping computed in an MV is frozen at insert time; the AI traffic category is computed at read time for that reason.

## Key files

- `tinybird/README.md`, `tinybird/datasources/slice_commits.datasource`
- `src/lib/tinybird/client.ts`, `src/lib/tinybird/query.ts`, `src/lib/tinybird/tenancy.ts`, `src/lib/tinybird/commits.ts`, `src/lib/tinybird/delete.ts`
- `scripts/tinybird/check-project.ts`, `scripts/tinybird/drift-check.ts`, `scripts/tinybird/apply-prompt-scope.ts`
- `src/lib/tinybird/__tests__/tenancy.test.ts`
