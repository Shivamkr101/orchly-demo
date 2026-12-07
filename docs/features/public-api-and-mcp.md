# Public API and MCP

Orchly exposes a REST API (`/v1`) and a remote MCP server (`/mcp`) for scripts, servers and AI clients such as Claude and ChatGPT connectors. Both run every call through one pipeline (`runPipeline`): authenticate, check scope, resolve the workspace, check plan and feature, rate limit, validate, check credits, apply idempotency, run the handler, then record usage and audit after the response. Endpoints are not hand-written copies: they are built from the same operations (`src/lib/ops`) and agent read tools the app and the in-app agent use. The public host is `api.orchly.ai` (rewritten onto `/api/v1/[[...path]]` and `/api/mcp`).

## Where it lives

| Piece | Path |
|---|---|
| REST entry | `src/app/api/v1/[[...path]]/route.ts` -> `src/lib/api/router.ts` |
| MCP entry | `src/app/api/mcp/route.ts` (Streamable HTTP) -> `src/lib/api/mcp/server.ts`, tools in `src/lib/api/mcp/catalog.ts` |
| OAuth discovery | `src/app/api/mcp/oauth-protected-resource/route.ts` (served at `/.well-known/oauth-protected-resource`) |
| Pipeline | `src/lib/api/pipeline.ts` |
| Endpoint definitions | `src/lib/api/endpoints/` (`account.ts`, `analytics.ts`, `ai-visibility.ts`, `brand-brain.ts`, `site.ts`, `results.ts`), registered in `src/lib/api/registry.ts`; paid features register their own endpoint groups there |
| Shared tools | `src/lib/toolset/` (`define.ts`, `tools.ts`, `agent.ts`): one definition served to the in-app agent and MCP |
| Saved results | `src/lib/results/` (store, DuckDB sandbox, SQL guard, roles, budget), operations in `src/lib/ops/results.ts` |
| Access keys | `src/lib/ops/access.ts`: one key per operation; API scopes and agent tool lists map onto it |
| Adapters | `src/lib/api/adapters.ts` (`opEndpoint` from an operation, `toolEndpoint` from an agent read tool) |
| Auth, keys, scopes | `src/lib/api/auth.ts`, `src/lib/api/keys.ts`, `src/lib/api/scopes.ts` |
| Limits, idempotency, usage | `src/lib/api/ratelimit.ts`, `src/lib/api/idempotency.ts`, `src/lib/api/usage.ts` |
| OpenAPI | `src/lib/api/openapi.ts`, served at `GET /v1/openapi.json` |
| Retired paths | `src/lib/api/gone.ts` (410 with the successor) |
| Key management UI | `src/components/settings/ApiKeysSettings.tsx`, routes `/api/api-keys`, `/api/api-keys/[id]` |
| Host rewrites | `src/proxy.ts` (`NEXT_PUBLIC_API_HOST`, default `api.orchly.ai`, read at run time) |

## How it works

1. **Credential** (`auth.ts`): either an API key `Authorization: Bearer obk_live_...` (organization-scoped, explicit scopes, optional `workspace_ids` allow-list) or a Supabase OAuth 2.1 access token for a person (full scopes, only workspaces they belong to). Lookups are cached in process (key 30s, OAuth 60s, workspace access 60s, unknown credential 10s), so a revoked key stops within 30 seconds.
2. **Scope:** `analytics:read`, `content:read`, `content:write`, `tasks:read`, `tasks:write`, `credits:spend`.
3. **Workspace:** from `X-Workspace-Id`, a `workspace_id` param or the MCP argument. A credential that reaches exactly one workspace may omit it.
4. **Plan and feature:** `canAccessFeature` (`src/lib/entitlements/features.ts`) returns `upgrade_required` for features above the plan.
5. **Rate limit:** one token bucket per organization (not per key), sized by plan via `apiHourlyLimit` (60 no plan, 250 Essential, 1,000 Pro, 5,000 Business, 20,000 Agency per hour), holding 5 minutes of budget. Endpoints cost tokens by kind (a read 1, an agent run 10). Upstash with an in-memory per-instance fallback; never open.
6. **Validate** input with the endpoint's zod schema; **credits** via `requireCredits` for `spend` endpoints.
7. **Idempotency:** writes accept `Idempotency-Key`; a replay returns the stored response.
8. **Handler** runs with the service-role client; tenancy is enforced by filtering on the resolved `workspaceId`, never by RLS.
9. **After the response:** usage counted in Redis and flushed daily to `api_usage_daily` by `api-usage-flush`; every non-read call is written to `api_audit_log` with `surface` (`rest` or `mcp`).

Endpoint kinds (`define.ts`): `read`, `write`, `spend`, `destructive`; the kind sets default cost, audit, idempotency and MCP hints.

Errors: a dependency that is down answers `unavailable` (503) or `upstream_timeout` (504) with `Retry-After`, never a 4xx. That includes the auth service: MCP answers 503 before the connector would ask the person to sign in again. Operations raise `OpError` with a `fix` sentence, which every surface passes on.

MCP calls that spend credits carry an idempotency key made from the exact arguments, so a client retry within 10 minutes replays the first answer instead of spending twice.

## Saved results

A read whose answer is bigger than one reply (200 rows, 24,000 characters) saves every row it read as a result instead of cutting it (`keepWholeAnswer`, `src/lib/agent-platform/core/large-results.ts`). The reply keeps the rows the tool chose to show and adds `saved`: the result id, its columns with roles, and how to explore it. A trend longer than the cap is shown rolled up to weeks or months while the daily rows are saved.

- The rows are a zstd Parquet file in the private Storage bucket `agent-results` (`<workspace>/<id>.parquet`), the metadata a row in `agent_results`. A result lives 24 hours and belongs to one workspace and one principal: `key:<id>` (API key), `user:<id>` (OAuth), `thread:<id>` (an in-app conversation or run). Anyone else gets not found.
- `get_results` (in-app and MCP) and `/v1/results` run the same four operations: `query_result` (one DuckDB SELECT, tables are result ids, the output is a new result), `read_result`, `export_result` (signed link, 6 hours), `list_results`.
- DuckDB runs per call in a sandbox that can read only the caller's files, with external access off and the configuration locked (`withSandbox`). The guard (`checkSql`) allows one SELECT and refuses SUM or AVG of a ratio or non-additive column with the right formula (`src/lib/results/roles.ts`): CTR, position, visibility and share of voice are ratios.
- Limits: 1,000,000 rows and 50 MB per result, 2,000,000 rows of SQL output, 500 saved answers or 20,000,000 rows per workspace per day, identical answers reused for 5 minutes.
- DuckDB is a native addon: `next.config.js` keeps it external and traces `libduckdb.so` into the agent, MCP, REST, Inngest and Workflow routes.

## Surface

- REST groups (see `GET /v1/openapi.json` for the full list): account (`/me`, `/context`, `/workspaces`, `/platforms`, `/credits`, `/usage`), analytics (`/ai-traffic/{metric}`, `/search-console/{metric}`, `/google-analytics/{metric}`, `/bing/{metric}`, `/site-baseline`, `/keywords`, `/shopping/...`), AI visibility (`/ai-visibility/{metric}`, `/responses`, `/prompts`, `/topics`, `/tags`, `/competitors`), Brand Brain (`/brand-brain`, `/brand-profile`), site (`/pages`). Paid editions add more groups.
- `POST /v1/runs/{id}/decision` answers a background run parked in `review`, the same decision as the Home card and Slack (`answerRun`).
- MCP tools: the shared tools (`src/lib/toolset`): `get_context` (MCP only: views workspace, brand, brand_section, headline), reads `query_metrics`, `get_results`, `list_records`, `inspect`, `search`; changes `manage_tracking`, `manage_brand_brain`; paid editions add more change tools through the same toolset. The only hand-written tool left in the catalog (`src/lib/api/mcp/catalog.ts`) is `get_account`, which is about the credential, not a workspace. `get_context` view brand returns the Brand Brain block every in-app agent starts with (`src/lib/brain/block.ts loadBrainBlock`), so a client and Orchly's agents know the business from the same words. Each change tool's actions keep the operations' names and each call is approved, rate-limited and credit-checked for its own action. An API key reaches the variants its scopes allow (`grantFromScopes`).
- Lists (`list_records` and the REST list paths) page by key: `limit` and `cursor` in, `next_cursor` out (`src/lib/ops/paging.ts`). The cursor is bound to the request that made it; sent with other filters it is refused rather than skipping rows. Lists ranked outside Postgres (pages, Site Health issues, AI answers) carry a position instead, bound the same way.
- `search` finds by meaning (kind site: the site's own pages; kind brand_brain), `src/lib/ops/search.ts`. Finding a record by its words is a list filter, not a search: measured over 60 days, that is how agents look things up, so there is no cross-kind index. `inspect` (kind url) fetches any URL live. Operations that return third-party text (`thirdPartyContent`) are marked for the model on every surface.
- Records live in `src/lib/ops/records/` (documents, pages, sitemap, Site Health issues, runs, content ideas runs, AI answers, shopping products); tracking lists keep their operations in `ops/tracking.ts`; the Brand Brain files keep theirs in `ops/brain.ts`. Paid features keep their operations beside their own code. `inspect` (kind document) returns the live markdown by section: the outline always, the sections that fit, and the ids of the rest.
- Analytics REST routes (`/ai-visibility/{metric}`, `/search-console/{metric}`, `/google-analytics/{metric}`, `/bing/{metric}`, `/ai-traffic/{metric}`, `/keywords`) run the metrics operations (`metricsEndpoint`) and return every row read.
- Agent tools called from the API or MCP carry `origin` `api` or `mcp`, so the agent audit row is skipped (the API audits itself).

## Data

| Table | Holds |
|---|---|
| `api_keys` | `key_hash` (sha256 of the secret; the secret is shown once), `key_prefix`, `scopes`, `workspace_ids`, `expires_at`, `revoked_at`, `last_used_at` |
| `api_audit_log` | non-read calls: route, method, status, surface, key or user, ip |
| `api_usage_daily` | request counts per day, route, surface, key (upserted by `api_usage_record_day`) |
| `agent_results` | saved results: owner, source and arguments, columns with roles, summary, file key, expiry (service role only) |

## Background jobs

- `api-usage-flush` (Inngest, 00:15 UTC daily): Redis usage counters to `api_usage_daily`.
- `agent-results-cleanup` (Inngest, hourly at :40): deletes results a day after they expire, files first.

## Things to check

- `curl -H "Authorization: Bearer $KEY" https://api.orchly.ai/v1/me` returns the principal and workspaces.
- Recent failures: `select route, status, count(*) from api_audit_log where created_at > now() - interval '1 day' and status >= 400 group by 1, 2;`
- Traffic: `select day, surface, sum(request_count) from api_usage_daily group by 1, 2 order by 1 desc limit 14;`
- Unit tests: `src/lib/api/__tests__/api.test.ts`, `registry.test.ts` (route collisions fail at load), `src/lib/results/__tests__/engine.test.ts` (sandbox and guard).
- Saved results end to end on real data: `npx tsx --env-file=.env.local scripts/results-smoke.ts <workspace_id>` (cleans up after itself).

## Gotchas and decisions

- Adding a public endpoint means adding an operation or agent tool and one registry entry; do not write a new handler with its own rules.
- The API does not use RLS; every handler must filter on `ctx.workspaceId`.
- MCP used to call REST over HTTP (double auth, miscounted usage); it now runs in process.
- MCP tool design. One tool per job, not per endpoint: a model picks from a short list far more
  reliably, and every definition is re-sent on every turn, so the budget is 30 to 40 tools for the
  whole product and a new feature becomes a `view` or `action` inside an existing tool. Reads and
  changes are separate tools, because clients let a person "always allow" a read-only tool but
  prompt before each call to one that changes things. Every view and action has its own exact input
  schema (a discriminated union under `request`); one object with every field optional led models
  to fill in the wrong fields. Not on MCP, deliberately: publishing, Slack, live-site changes,
  in-app-only tools that need a person in the Orchly chat (`ask_user`, `render_chart`), what the
  client already has (web search, scraping), and authoring tools few MCP users need.
- Old v1 paths (e.g. `/tasks`, `/brands`, `/validate`) answer 410 with the successor.
- The bare API host root rewrites to `/api/v1`, which the router answers as `GET /me`.

## Key files

- `src/lib/api/pipeline.ts`, `src/lib/api/auth.ts`, `src/lib/api/registry.ts`, `src/lib/api/adapters.ts`
- `src/lib/api/mcp/server.ts`, `src/lib/api/mcp/catalog.ts`
- `src/lib/api/ratelimit.ts`, `src/lib/entitlements/features.ts`
- `src/app/api/v1/[[...path]]/route.ts`, `src/app/api/mcp/route.ts`
