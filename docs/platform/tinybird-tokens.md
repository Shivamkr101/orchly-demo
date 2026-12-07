# Tinybird tokens

The app reads three token env vars and never falls back from one to another. Set each in Vercel (Production and Preview) and in `.env.local`.

| Env var | Token | Used by | Scope |
|---|---|---|---|
| `TINYBIRD_INGEST_TOKEN` | `app_ingest` | `ingest()` in `src/lib/tinybird/client.ts` (Events API) | `DATASOURCES:APPEND` on the 27 datasources that declare `TOKEN "app_ingest" APPEND` in their `.datasource` file. Deployments create and keep it. |
| `TINYBIRD_READ_TOKEN` | `dashboard_read` | `queryPipe` (`src/lib/tinybird/query.ts`) and paid features' readers | `PIPES:READ` on every endpoint; each endpoint grants it with `TOKEN "dashboard_read" READ`. |
| `TINYBIRD_DELETE_TOKEN` | workspace admin token value | `deleteRows` in `src/lib/tinybird/delete.ts`, called only by AI traffic (`deleteVisitSlice`) and Site Health ingest | Tinybird Forward has no delete-only scope (datafiles allow READ and APPEND only, and the API refuses to mint resource-scoped tokens), so this holds the admin value. The guard test keeps it inside the delete helper. |

`TINYBIRD_ADMIN_TOKEN` belongs only in a maintainer's `.env.local`, for `scripts/` (backfills, copy runs, drift check). The app never needs it, so never set it on a deployment.

GSC and GA4 syncs no longer delete: they write versioned rows and commit each day in `slice_commits` (see `docs/platform/tinybird.md`), so routine re-syncs create no delete jobs.

## Rotating
1. Workspace admin token: rotate it in Tinybird, then update `TINYBIRD_DELETE_TOKEN` in Vercel and both `TINYBIRD_DELETE_TOKEN` and `TINYBIRD_ADMIN_TOKEN` in `.env.local`, and redeploy.
2. `app_ingest` or `dashboard_read`: refresh in Tinybird, paste into the matching Vercel var, redeploy.

## Guard
`src/lib/tinybird/__tests__/tenancy.test.ts` fails if application code reads the admin or signing token, or if any file other than `src/lib/tinybird/delete.ts`, `src/lib/tinybird/client.ts` (defines the token getter) and `src/lib/env.ts` (only checks it is set) uses the delete token, `/v0/sql` or the datasource delete API.
