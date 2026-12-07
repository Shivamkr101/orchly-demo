# Cloudflare Workers

Orchly runs on Cloudflare Workers (Workers Paid) as one Worker built by OpenNext (`@opennextjs/cloudflare`). This doc holds the results of the D11 feasibility test: what was measured, what does not work on Workers yet, and what an install has to set up. Nothing has been deployed to a Cloudflare account yet; every number below comes from a local build and `wrangler dev`.

## Verdict

**One Worker works.** The whole app (community and cloud code) builds, fits under the size limit with about 10 MiB to spare, starts, and serves pages, API routes, MCP and the Inngest endpoint locally. The request-time disk reads and native modules the test found are fixed or degrade cleanly (below); what remains is untested against real services. Splitting into several Workers or falling back to Cloudflare Containers is not needed today. The plan to split only comes in if the bundle grows past the limit (see "If the bundle outgrows one Worker").

## How it is built

| File | What |
|---|---|
| `wrangler.jsonc` | Worker name, `compatibility_date` 2026-11-01, `nodejs_compat` + `global_fetch_strictly_public`, bindings below |
| `open-next.config.ts` | OpenNext config: R2 incremental cache |
| `next.config.js` | `ORCHLY_BUILD_TARGET=cloudflare` (or `WORKERS_CI=1`, set in Cloudflare's Workers Builds) swaps DuckDB for `src/lib/results/duckdb-unavailable.ts`, sets `ORCHLY_SAVED_RESULTS=off` (`src/lib/results/availability.ts`) and ignores ws's optional `bufferutil` / `utf-8-validate` (both would otherwise fail OpenNext's bundle) |
| `src/lib/browser/index.ts` | On Workers, Chromium is a Browser Rendering session from the `BROWSER` binding (`@cloudflare/puppeteer`) |
| `src/lib/runtime.ts` | `onWorkers()`, and the `CloudflareEnv` type for bindings the app reads |
| `scripts/codegen/generate-modules.mjs` | Runs before every build: bundles the WordPress plugin ZIP and Tailwind's stylesheet as `*.generated.ts` modules, since a Worker has no project files on disk |
| `.github/workflows/cloudflare.yml` | CI: `npm run cf:build`, then fails when the Worker passes 60 MiB |

Scripts: `npm run cf:build` (OpenNext build, which runs `npm run build` itself), `npm run cf:preview` (build, then `wrangler dev` on the built Worker) and `npm run deploy` (the Deploy button's deploy step: migrations when enabled, then OpenNext's bundle of an existing Workers build, then `opennextjs-cloudflare deploy`). Local runtime vars go in `.dev.vars` (gitignored); use placeholders, never production keys.

Bindings:

| Binding | Type | Used for |
|---|---|---|
| `ASSETS` | Static assets | `/_next/static`, `public/` |
| `NEXT_INC_CACHE_R2_BUCKET` | R2 bucket `orchly-opennext-cache` | Next's incremental cache (the app is dynamic; this holds `fetch` responses cached with `revalidate`) |
| `WORKER_SELF_REFERENCE` | Service (itself) | OpenNext cache revalidation |
| `IMAGES` | Images | `next/image` optimization |
| `BROWSER` | Browser Rendering | Report PDFs (`src/lib/reports/pdf.ts`) |

## Measured

| What | Result |
|---|---|
| Worker size, uncompressed | **49.6 MiB** (wrangler `Total Upload: 50747 KiB`; 53.6 MiB in the first test) |
| Worker size, gzip | 11.4 MiB (`gzip: 11685 KiB`) |
| Limit (Workers Paid) | **64 MiB uncompressed**; Cloudflare states there is no compressed size limit ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/), page updated 25 Nov 2026) |
| Static assets | 15 MiB, 1,074 files (separate from the Worker size) |
| Startup (global scope) | 466 ms in `wrangler check startup` on an Apple Silicon laptop; the limit is 1 s. Production hardware may be slower, so check it after the first deploy |
| Build time | about 8 minutes locally (`next build` plus OpenNext bundling) |

What filled the 53.6 MiB of the first test: 23 MiB of webpack server chunks, 10 MiB of per-route app code (669 route files), 3 MiB of Next itself, then small packages (puppeteer-core and its deps about 1.3 MiB, which never run on Workers). The biggest single chunk (2.1 MiB) is the agent platform (`@vercel/sandbox`, `chat`).

Local requests on the built Worker, with placeholder env values and no services:

| Request | Result |
|---|---|
| `/`, `/signin`, `/signup`, `/acme`, `/settings`, `/share/abc` | 200, pages render (first request 0.7 s, then 30 to 110 ms) |
| `/_next/static/*.js`, `/icon.svg` | 200 from assets |
| `/api/health` | 503 `{"failing":["supabase","tinybird"]}`, as expected with placeholder hosts |
| `/api/v1`, `/api/mcp` and the paid features' routes | 401, so the route modules load |
| `/api/inngest` | 401 (signature check), the Inngest handler loads |
| `/api/shared-reports/abc/pdf` | 404 after the Supabase lookup timed out |
| `/api/plugins/wordpress/version`, `/download` | 200; the downloaded ZIP hashes to the `sha256` the version route publishes |
| `/api/plugins/wordpress` | 400 (auth), the route module loads |

The environment check (`src/lib/env.ts`) works on Workers: with a required variable missing, every request fails with the variable named.

Browser Rendering was checked with a throwaway Worker on the same `BROWSER` binding under `wrangler dev`: launch, screenshot, and reuse of the session by the next request all worked. Reuse only works when the earlier request disconnected, which is why `releaseBrowser` exists. The PDF route itself was not run end to end, because it needs a real report in Supabase.

## Blockers

Fixed (paid features have their own list in their docs):

- **Saved results are off on Workers.** They need DuckDB (a native addon) and a disk for result files, and a Worker has neither. The build sets `ORCHLY_SAVED_RESULTS=off`: the `get_results` tool and the `/v1/results` endpoints are not offered, and a read larger than one reply returns the rows that fit with a note to narrow the question. Everything else behaves as on the other targets.
- **ws native helpers** (`bufferutil`, `utf-8-validate`) were left as unresolved externals by webpack and failed OpenNext's esbuild pass. They are ignored in the Workers build; ws runs without them.
- **WordPress plugin routes** read `wordpress-plugin/` from disk (`ENOENT /bundle/wordpress-plugin/orchly.php`). The ZIP, its SHA-256 and the plugin metadata are now built at build time (`scripts/codegen/wordpress-plugin.mjs`) into `src/lib/wordpress/plugin-meta.generated.ts` and `plugin-zip.generated.ts`, which every runtime bundles. The ZIP is byte-for-byte reproducible (fixed entry dates, explicit folder entries).

Still different on Workers:

- **Saved results** are off (above).

Untested, likely to work, check after the first deploy:

- **OpenTelemetry** (`src/instrumentation.ts`, `@vercel/otel`) registered without errors, but no PostHog token was set, so export was never exercised.

Runtime limits to keep in mind (Workers Paid): 128 MB memory per isolate, 30 s CPU per request by default (configurable up to 5 minutes with `limits.cpu_ms` in `wrangler.jsonc`), 10,000 subrequests per request, no limit on wall-clock duration while the client stays connected. The report PDF (3x screenshots per slide in pdf-lib) and attachment text extraction (pdfjs, mammoth) are the code most likely to hit the memory limit. Browser Rendering on Paid: 200 concurrent browsers per account, 3 new browsers per second, a session closes after 60 s idle unless `keep_alive` is set (the app sets 5 minutes).

## If the bundle outgrows one Worker

The fallback order, should the size reach the limit:

1. **Split Workers.** Ingest (`/api/ai-traffic/track`, `/api/plugins/wordpress/stats`) and the public API / MCP (`/api/v1`, `/api/mcp`) become their own Workers, routed by path on the same zone. OpenNext builds one Worker per Next app, so a split means separate small entry points, not a second copy of the app. CI watches the size (`.github/workflows/cloudflare.yml` reads the `Total Upload` line of `wrangler deploy --dry-run` and fails above 60 MiB); start this when it fails.
2. **Cloudflare Containers.** The Docker image runs unchanged, including DuckDB, sharp and local Chromium. It is the escape hatch if a Node-only dependency cannot be replaced.

Removing per-route duplication matters more than any single package: most of the size is the app's own server code, compiled once per route.

## What an install needs

The Deploy to Cloudflare button does steps 2 to 4 itself (`deploy-buttons.md`). By hand:

1. A Workers Paid plan (Browser Rendering is included with it).
2. The R2 bucket: `wrangler r2 bucket create orchly-opennext-cache`.
3. Build once, with no install values: `npm run cf:build`, then `npx opennextjs-cloudflare deploy`. The `NEXT_PUBLIC_*` values are read at run time (`src/lib/public-env.ts`), so one build serves any account.
4. Runtime secrets with `wrangler secret put` (or `wrangler secret bulk`): every variable `.env.example` marks REQUIRED, including `NEXT_PUBLIC_APP_URL` set to the Worker's domain.
5. A custom domain or route for the Worker, then the usual URL setup: Supabase auth redirect URLs, Inngest app URL (`/api/inngest`), OAuth callbacks.

## Things to check

- The Cloudflare CI job fails above 60 MiB; locally, `npm run cf:build` then `npx wrangler deploy --dry-run --outdir /tmp/worker` prints the same `Total Upload` line.
- A 500 with `ENOENT /bundle/...` in `wrangler tail` means code reading a project file at request time; move that read into `scripts/codegen/generate-modules.mjs`.
