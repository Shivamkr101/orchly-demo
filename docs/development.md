# Developing Orchly

How the repository is laid out, how to run it locally, and what CI checks. The conventions every
change follows are in `CONTRIBUTING.md`.

## Repo map

```
src/app/                 Pages (app/[workspaceSlug]/...) and API routes (app/api/...)
src/components/          UI, grouped by feature; shared primitives in components/ui
src/lib/                 Domain logic, one folder per domain:
  ai-visibility/ perception/ shopping/ brand-identity/   AI search tracking and analysis
  gsc/ ga4/ bing/ organic/ pages/ keywords/             organic search and Page 360
  ai-traffic/ brain/                                    AI traffic, Brand Brain
  api/ ops/ agent-platform/                             public API, MCP server and the tools they run
  edition/                                              the registries paid features plug into
  tinybird/ analytics/ supabase/ cache/ security/ crypto/   infrastructure clients and guards
src/inngest/             Inngest functions (syncs, schedulers, fan-outs)
supabase/migrations/     The database schema; builds from empty and upgrades any earlier install
tinybird/                Tinybird project: datasources, materializations, endpoints (README inside)
docker/                  The Docker stack (compose file and its .env template)
packages/create-orchly/  `npx create-orchly`, the Docker installer
wordpress-plugin/        The Orchly WordPress plugin (4.x); wordpress-plugin-dev/ has its Docker E2E
scripts/                 Codegen, checks, the perf harness and database helpers
docs/                    Feature and platform docs, indexed in docs/README.md
```

**One job system.** Inngest runs every scheduled, fan-out and durable job (syncs, tracking runs,
reports), the same way on every deploy target. See
`docs/platform/background-jobs.md`.

## Local setup

Requires Node 24 (as in CI) and npm.

```bash
npm ci
cp .env.example .env.local      # fill in what you need; see below
npm run dev                     # http://localhost:3000
```

- **Database.** Point `NEXT_PUBLIC_SUPABASE_URL` and the keys at a Supabase project. For a local
  stack: `supabase start` then `supabase db reset` replays the baseline and later migrations.
- **Background jobs.** Set `INNGEST_DEV=1` and run the Inngest dev server:
  `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`.
- Without Tinybird, Upstash or PostHog credentials the pages that need them fail or switch off;
  the rest of the app still runs.

## Environment

Every variable the code reads is listed in `.env.example`, grouped with one-line comments.
`src/lib/env.ts` holds the schema: the required set (Supabase, Tinybird read and ingest, Inngest
keys, Upstash) is checked at startup from `src/instrumentation.ts`. On a
Production deploy a missing one is logged as an error naming it; elsewhere it is a warning.
Tinybird token scopes: `docs/platform/tinybird-tokens.md`. Never commit values; `.env.local` is ignored.

## Scripts

| Command | What |
|---|---|
| `npm run dev` | Dev server (webpack) |
| `npm run build` | Production build |
| `npm test` | Unit tests (vitest, in each `__tests__` folder) |
| `npm run test:coverage` | Unit tests with a v8 coverage report in `coverage/` |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run db:types` | Regenerate `src/types/database.ts` from the local database (`supabase db start`) or a database URL |
| `npm run test:wordpress` | WordPress plugin E2E (needs `npm run wp:up`, Docker) |
| `npm run schema-health` | Check the live schema for regressions (missing callees, open policies) against `scripts/schema-health.baseline.json` |

## CI gates

On every pull request and every push to `main`:

- `tests.yml`: types (`tsc`), lint, `docs:check --strict`, unused code (`knip`), unit tests, a
  production build with placeholder env, `npm audit` for critical advisories, the Tinybird project
  check, the ClickHouse backend tests, and a replay of every migration on an empty database.
- `docker.yml` builds the image and `cloudflare.yml` builds the Worker and checks its size.
- `wordpress-plugin.yml` lints the plugin on PHP 7.4 to 8.4 and runs its end-to-end tests against
  the latest WordPress and SEO plugins, when plugin paths change.
- `fresh-install.yml` installs Orchly on Docker from an empty database every night.

## Observability

Errors from routes, server actions, renders and background jobs go to PostHog Error Tracking, as do
LLM traces for agent chat and runs. There is no Sentry. How errors are captured and where to look:
`docs/platform/observability.md`.
