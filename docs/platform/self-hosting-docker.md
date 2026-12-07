# Self-hosting on Docker

A Docker install is two compose stacks: Supabase (Postgres, Auth, Storage), from Supabase's own
compose file, and Orchly's `docker/compose.yaml`, which runs the app with ClickHouse (analytics),
Redis behind an Upstash-compatible REST proxy (caches and rate limits) and a self-hosted Inngest
server (background jobs). The image holds nothing install-specific: every value, the browser's
Supabase URL and app URL included, is read when the container starts, so one prebuilt image serves
any install. Vercel and Cloudflare installs use the same code with Tinybird and Upstash instead
(`docs/platform/analytics.md`).

## Where it lives

| Piece | File |
|---|---|
| Image | `Dockerfile` (stages `deps`, `build`, `runtime`), `.dockerignore` |
| Container start | `scripts/docker/entrypoint.sh`: ClickHouse schema, then `node server.js` |
| Stack | `docker/compose.yaml`, `docker/.env.example`; `docker/compose.build.yaml` builds the app from the checkout |
| Standalone server | `output` in `next.config.js` (`.next/standalone`, off on Vercel) |
| CI | `.github/workflows/docker.yml` (builds the image on every change, never pushes); `.github/workflows/docker-release.yml` publishes it for each release |

## Services

| Service | Image | Data | Healthcheck |
|---|---|---|---|
| `app` | `ghcr.io/orchly-ai/orchly:<ORCHLY_VERSION>` (amd64 and arm64) | none (stateless) | `GET /api/health` (Supabase and ClickHouse answer) |
| `clickhouse` | `clickhouse/clickhouse-server:26.8` (the LTS line CI tests) | volume `clickhouse-data` | `SELECT 1` |
| `redis` | `redis:8-alpine`, append-only file | volume `redis-data` | `redis-cli ping` |
| `redis-http` | `hiett/serverless-redis-http:0.0.10` (SRH) | none | port open |
| `inngest` | `inngest/inngest:v1.53.0`, `inngest start` | volume `inngest-data` (SQLite) | `inngest alpha doctor healthcheck` |

The app reaches the others by service name; `docker/compose.yaml` sets `CLICKHOUSE_URL`,
`UPSTASH_REDIS_REST_URL`, `INNGEST_BASE_URL` and `INNGEST_DEV=0` itself. Inngest finds the app at
`http://app:3000/api/inngest` and polls it every minute, so a rebuilt app is synced without a manual
step. Only the app port (`ORCHLY_PORT`, default 3000) is published; the Inngest dashboard is bound
to `127.0.0.1:8288` because it has no login.

## Install

**With the installer.** `npx create-orchly` (`packages/create-orchly/`) does steps 3 to 5: it clones
the repository, asks for the Supabase URL, keys and connection string, writes the `.env` beside
`docker/compose.yaml` with every secret generated, applies the schema and starts the stack. Steps 1 and 2 (a Supabase both sides can
reach) come first either way. By hand:

1. **Supabase.** Follow Supabase's self-hosting guide (supabase.com/docs/guides/self-hosting/docker):
   copy the `docker` folder of Supabase's GitHub repository, set its `.env` (passwords, JWT
   secret, `ANON_KEY`, `SERVICE_ROLE_KEY`, SMTP), and `docker compose up -d`. In its `.env` set
   `SITE_URL` to Orchly's public URL and add `<that URL>/**` to `ADDITIONAL_REDIRECT_URLS`.
2. **Give Supabase an address both sides reach.** Browsers and the Orchly container must use the
   same Supabase URL (auth cookies are named after its host), so it cannot be `localhost`. Put Kong
   (port 8000) behind your reverse proxy, e.g. `https://supabase.example.com`, or use the host's
   address, e.g. `http://192.168.1.20:8000`.
3. **Schema.** From the Orchly checkout, apply the migrations to that database through Supavisor:
   `npx supabase@3.2.0 db push --include-seed --remote "postgresql://postgres.<POOLER_TENANT_ID>:<POSTGRES_PASSWORD>@<supabase host>:5432/postgres"`.
   The folder builds the whole schema from empty (`CONTRIBUTING.md`). `--include-seed` adds the
   reference rows, including the one that marks the database as a self-hosted install
   (`docs/platform/database.md`); it is safe to repeat.
4. **Configure Orchly.** Copy `docker/.env.example` to `.env` in the same folder and fill in
   every `REQUIRED` line. Generate secrets with `openssl rand -hex 32`; `INNGEST_SIGNING_KEY` must be hex.
5. **Start.** `docker compose -f docker/compose.yaml up -d`. It pulls the release named by
   `ORCHLY_VERSION`; set it to the release you checked out. The app starts once ClickHouse, the Redis proxy and Inngest are healthy, applies the
   ClickHouse schema, and serves on `ORCHLY_PORT`. Put a TLS-terminating proxy in front of it at
   `NEXT_PUBLIC_APP_URL`.

**Checking it.** Settings, Install, Status (shown to the install's owner only) checks Supabase, the
analytics store and Redis when it opens, says whether Inngest's keys are set, and lists the optional
features with the variables each one still needs (`src/lib/instance/status.ts`). Its last section
signs the owner up for release and security emails, optional and off until they subscribe
(`telemetry.md`).

**Data and Google.** Add a Bright Data key so prompts collect answers (`brightdata-setup.md`), and a
Google OAuth client for Google sign-in, Search Console and GA4 (`google-setup.md`).

**Who can sign up.** The first account on an install becomes its owner. After that, new accounts are
by invitation (Settings, Team), because every account runs on the install's own API keys. The owner
can open signups with the switch on Settings, Team. The database enforces it (`enforce_instance_signup`
on `auth.users`), and the sign-up page says when an install is invite-only.

**Building the image yourself.** To run unreleased changes or your own modifications, add the build
file: `docker compose -f docker/compose.yaml -f docker/compose.build.yaml up -d --build`. The first
build takes several minutes.

## Variables

`docker/.env.example` lists what a Docker install sets, with comments. What the app refuses to start
without (`src/lib/env.ts`, checked from `src/instrumentation.ts` on boot; a Docker container is a
production runtime, so a missing one stops it and is named in the log):

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_APP_URL` | Public URL of the install |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Also sent to the browser |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only |
| `CLICKHOUSE_PASSWORD` (and `CLICKHOUSE_USER`, `CLICKHOUSE_DATABASE`) | Shared by the ClickHouse container and the app |
| `UPSTASH_REDIS_REST_TOKEN` | Shared by the REST proxy (`SRH_TOKEN`) and the app |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Shared by the Inngest server and the app |

Every variable is read at container start, `NEXT_PUBLIC_*` included: change one, then
`docker compose -f docker/compose.yaml up -d` recreates the container with it, no rebuild. The
`NEXT_PUBLIC_*` ones reach the browser through the page (`src/lib/public-env.ts`). The full catalog of optional feature keys is the repository's `.env.example`.

## Upgrade

1. Check out the new release tag (`git fetch --tags && git checkout v<version>`) and set
   `ORCHLY_VERSION` to it in the `.env` beside `docker/compose.yaml`. Releases can be skipped: migrations are written to
   upgrade any earlier schema.
2. Apply Postgres migrations with the `db push` command above, before the new app starts. They only
   add (expand, then contract a release later), so the running app keeps working meanwhile.
3. `docker compose -f docker/compose.yaml up -d` (with the build file if you build your own). The new container applies ClickHouse schema
   changes at start; Inngest picks up new or changed functions within a minute.

The ClickHouse migration makes additive changes only. When a release changes a column type or a
sorting key on a table that holds data, it stops with "needs a manual migration" and the app does
not start; the steps are in `docs/platform/analytics.md`. Image versions in `docker/compose.yaml`
move with the repository; read the diff of that file before upgrading.

## Backups

- Supabase: its database, per Supabase's self-hosting docs.
- `clickhouse-data`: analytics facts. ClickHouse's `BACKUP DATABASE` or a stopped-volume copy.
- `inngest-data`: queued and running jobs only; losing it drops in-flight runs, and crons carry on.
- `redis-data`: caches and rate-limit windows; safe to lose.

## Things to check

- `docker compose -f docker/compose.yaml ps`: every service `healthy`.
- `docker compose -f docker/compose.yaml logs app`: an `[env]` line names any missing variable; an
  `orchly:` line says whether the ClickHouse schema applied.
- Inngest dashboard (`http://127.0.0.1:8288` on the host): the app is synced and the analytics copy
  crons (`analytics-copy-*`) run.
- `curl -s localhost:3000/api/health` returns `{"status":"ok"}`; otherwise `failing` names the store.

## Gotchas and decisions

- **Prebuilt images work.** The public config is read at run time (`src/lib/public-env.ts`): the
  root layout renders it into each page for the browser, and `src/proxy.ts` builds the CSP with this
  install's Supabase and PostHog hosts per request. An image built once serves any install,
  which is what lets every release ship as one published image.
- **Standalone output.** The runtime stage holds `.next/standalone` (traced files only, no
  `node_modules` install), `.next/static` and `public/`. `outputFileTracingIncludes` lists files the
  tracer cannot see (DuckDB's `libduckdb.so` for both Linux architectures); a missing one fails
  only at run time on the route that needs it. The WordPress plugin and Tailwind's stylesheet are
  compiled into the server as generated modules (`scripts/codegen/generate-modules.mjs`).
- **Non-root.** The server runs as `node` and writes only `.next/cache`.
- **Chromium** is Debian's package (`CHROME_PATH=/usr/bin/chromium`), used by `src/lib/browser`.
  `shm_size` is raised for it.
- **`HOSTNAME=0.0.0.0`** is set in the image: Docker sets `HOSTNAME` to the container id, and the
  standalone server listens on it.
- **Inngest storage** is SQLite on a volume. For more throughput, point it at Postgres and Redis
  with `INNGEST_POSTGRES_URI` and `INNGEST_REDIS_URI` (Inngest's self-hosting docs).
