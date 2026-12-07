# Deployment and CI

Orchly ships as several independently deployed pieces: the Next.js app (on Vercel, Cloudflare Workers or Docker), Postgres migrations (`supabase db push`), the Tinybird project (`tb --cloud deploy`) and Inngest functions (synced from the app's `/api/inngest` endpoint). Self-hosted Docker installs build their own image from the `Dockerfile` (`docs/platform/self-hosting-docker.md`). CI (GitHub Actions) checks types, lint, unit tests, a production build, dependency audit, the Tinybird project and a full migration replay on every pull request and every push to `main`; it never deploys. Renovate keeps dependencies moving on a weekly schedule.

## Where it lives

| Piece | Config |
|---|---|
| Cloudflare | `wrangler.jsonc`, `open-next.config.ts`, `npm run cf:build` (see `docs/platform/cloudflare.md`) |
| App | `vercel.json` (build, `maxDuration` 800 for `/api/inngest`, headers), `next.config.js` (fixed security headers, file tracing), `src/proxy.ts` (API host routing, page CSP) |
| CI | `.github/workflows/tests.yml`, `.github/workflows/cloudflare.yml`, `.github/workflows/wordpress-plugin.yml` |
| Migrations | `supabase/migrations/` (baseline `20260929000000_baseline.sql` plus later files) |
| Tinybird | `tinybird/` (see `docs/platform/tinybird.md`) |
| Docker self-host | `Dockerfile`, `.dockerignore`, `docker/compose.yaml`, `docker/.env.example`, `scripts/docker/entrypoint.sh` |
| Env | `.env.example` (every variable the code reads, grouped), `src/lib/env.ts` (validated subset) |
| Dependencies | `renovate.json` |

## CI jobs (`tests.yml`)

| Job | What it runs |
|---|---|
| Types, lint and unit tests | `npm ci`, `npx tsc --noEmit -p tsconfig.json`, `npm run lint`, `npx vitest run` (Node 24) |
| Production build | `npm run build` with placeholder Supabase env values |
| Dependency audit | `npm audit --omit=dev --audit-level=critical` |
| Tinybird project | `node scripts/tinybird/check-project.ts` (static: tokens, required `workspace_id`, dangling references); plus `tb --cloud deploy --check` with CLI `tinybird==4.6.19` when the TINYBIRD_CI_TOKEN repository secret exists |
| Migrations replay | Supabase CLI 3.2.0 `supabase db start` rebuilds the database from `supabase/migrations` alone and asserts every file was recorded |

`docker.yml` runs only when the image's inputs change (`Dockerfile`, `docker/`, `scripts/docker/`, `next.config.js`, the lock file, `patches/`): it builds the image once with no install values, never pushes, and checks the runtime holds `server.js`, the ClickHouse migration and Chromium. `wordpress-plugin.yml` runs only when plugin paths change: PHP lint on 7.4 to 8.4, WPCS and PHPStan, Docker E2E (see `docs/features/wordpress-plugin.md`). `cloudflare.yml` runs on every change except docs-only ones: `npm run cf:build` with placeholder env, then `wrangler deploy --dry-run`, failing when the Worker's `Total Upload` passes 60 MiB (the Workers Paid limit is 64 MiB; see `docs/platform/cloudflare.md`).

## How to deploy each piece

1. **App.** On Vercel, a push to the production branch builds (`npm run build`) and deploys; long routes need Fluid Compute for `maxDuration = 800`. On Cloudflare, see `docs/platform/cloudflare.md`.
2. **Migrations.** Add a timestamped file under `supabase/migrations/`, then `supabase db push` against the linked project. Regenerate types with `npm run db:types` (writes `src/types/database.ts`). Never change the schema in the dashboard.
3. **Tinybird.** From `tinybird/`: `tb --cloud deploy --check`, run `node scripts/tinybird/drift-check.ts`, then `tb --cloud deploy`. Deploy Tinybird **before** the app when the app starts calling a new pipe or column, **after** the app when it stops calling one being removed.
4. **Inngest.** Functions register when Inngest syncs `/api/inngest` after an app deploy. Concurrency above the plan ceiling (5) makes the whole sync fail.
5. **Background work.** All on Inngest, synced from `/api/inngest` on deploy. There are no Vercel crons or Vercel Workflows.
6. **Docker self-host.** Not deployed by us: each install pulls the release image (`docs/platform/self-hosting-docker.md`). A version tag `v<major>.<minor>.<patch>` on the repository publishes it: `.github/workflows/docker-release.yml` builds amd64 and arm64 natively and tags `ghcr.io/orchly-ai/orchly` with the version, `<major>.<minor>` and `latest` (pre-release tags such as `v1.2.0-rc.1` skip `latest`). A release must keep `docker/compose.yaml` and `docker/.env.example` in step with `src/lib/env.ts`.

## Environment variables

- `.env.example` is the list of every variable, grouped: Supabase, Tinybird, background jobs, cache and rate limits, AI models, agents, app URLs and ownership, observability, billing and email, security, data providers, OAuth, edge function secrets, crawl worker, scripts.
- `src/lib/env.ts` validates the ones the server cannot run without. Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `NEXT_PUBLIC_APP_URL` (except on Vercel), and either `CLICKHOUSE_URL` or `TINYBIRD_HOST`, `TINYBIRD_READ_TOKEN`, `TINYBIRD_INGEST_TOKEN`. Enforced on every production runtime (`NODE_ENV=production`, and on Vercel only `VERCEL_ENV=production`), which includes a Docker container; elsewhere a missing value is a warning. `src/instrumentation.ts` reports gaps on the first request.
- Public config (`src/lib/public-env.ts`). Next inlines a literal `process.env.NEXT_PUBLIC_*` read at build time, which would freeze it into a prebuilt Docker image or Workers bundle. So the browser-visible values (Supabase URL and anon key, app URL, API base and host, PostHog key and host, Turnstile site key) are read through `publicEnv()`: on the server from `process.env` on every call; in the browser from a JSON block (`PublicEnvScript`) the root layout renders first in `<head>`, before any app script runs. Rendering it per request makes every page dynamic (`connection()`), none prerendered. `src/lib/__tests__/public-env.test.ts` fails CI on a literal read. `NEXT_PUBLIC_ORCHLY_EDITION` stays a build setting: it selects code (Cloud-only routes, `isCloud` branches on both sides) and Orchly Cloud is built on its own.
- Secrets shared between Vercel and Supabase functions must match: `SECRETS_ENCRYPTION_KEY` and its companions, and the Google and other OAuth client ids (`docs/platform/secrets.md`).

## Renovate

- Weekly, Monday before 9am (Asia/Kolkata); at most 6 open and 3 per hour; packages must be 3 days old (`minimumReleaseAge`).
- One grouped PR for npm minor and patch updates; devDependency patches get their own PR and automerge once CI passes; majors are separate. GitHub Actions pinned to digests. Lock file maintenance monthly. Vulnerability alerts at any time, labelled `security`.

## Before a release

1. CI green on the branch.
2. New env vars added to `.env.example` and to every target's environment.
3. Migrations applied before the code that needs them; `npm run db:types` committed.
4. Tinybird deployed in the right order relative to the app.
5. Tag the release (`v<major>.<minor>.<patch>`) as a GitHub Release with notes; the tag publishes the Docker image, and `npx create-orchly` installs the newest stable tag.
6. After deploy, watch the Inngest sync (no "concurrency limit" errors) and error tracking for the first hour.

## Things to check

- `supabase migration list` shows local and remote in sync.
- Inngest dashboard: app synced, function count matches `allFunctions` in `src/inngest/functions.ts`.

## Gotchas and decisions

- CI has no secrets beyond the optional Tinybird token and never deploys.
- The migrations replay uses the Supabase CLI rather than a bare Postgres image because the baseline needs `auth.uid()`, the `cron` schema and storage.
- `output: 'standalone'` is set everywhere except Vercel (`VERCEL` is set in its builds), which packages functions from the same traces. The Docker image runs `.next/standalone/server.js`, so a file the tracer misses breaks only Docker: add it to `outputFileTracingIncludes`.
- Docker-only changes (`Dockerfile`, `.dockerignore`, `docker/`) do not trigger a Vercel build (`scripts/vercel/ignore-build.sh`).
- Files the server needs from the project (such as the WordPress plugin ZIP and its metadata) are bundled as gitignored `*.generated.ts` modules by `scripts/codegen/generate-modules.mjs`, which `prebuild`, `predev`, `pretypecheck` and `pretest` run (`npm run generate` by hand, and in CI before `tsc` and `vitest`). Do not read project files at request time: a Cloudflare Worker has none.
- `TINYBIRD_DELETE_TOKEN` is optional in `env.ts` for now; selective Tinybird deletes throw without it.

## Key files

- `.github/workflows/tests.yml`, `.github/workflows/docker.yml`, `.github/workflows/cloudflare.yml`, `vercel.json`, `next.config.js`, `renovate.json`, `Dockerfile`
- `src/lib/env.ts`, `.env.example`, `src/instrumentation.ts`
- `scripts/tinybird/check-project.ts`, `scripts/tinybird/drift-check.ts`
