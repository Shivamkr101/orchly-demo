# Testing

Orchly's automated tests are Vitest unit tests in `__tests__` folders under `src/`, about 130 files, all running in Node with no network and no real database. They pin the parts where a silent mistake is expensive: tenancy and route auth, approval and autonomy rules, credit pricing and metering, security helpers, Tinybird query contracts, agent run decisions and pure scoring or arithmetic. Anything that mostly talks to Supabase or Tinybird is verified against real data with scripts instead of mocks. The WordPress plugin has its own Docker end-to-end suite. CI runs the unit suite on every pull request and every push to `main`.

## Where it lives

| Piece | Path |
|---|---|
| Config | `vitest.config.mts` (alias `@` -> `src`, `environment: 'node'`, include src/**/__tests__/**/*.test.ts) |
| Supabase double | `src/lib/__tests__/fake-supabase.ts` (`fakeSupabase(resolve)`) |
| Redis double | `src/lib/cache/__tests__/fake-redis.ts` (`fakeRedis()`) |
| WordPress E2E | `wordpress-plugin-dev/e2e/` (own `vitest.config.mts`) |
| Data checks against real systems | `scripts/` (below) |

## How to run

| Command | What |
|---|---|
| `npx vitest run` (or `npm test`) | whole unit suite, as CI runs it |
| `npx vitest run src/lib/agent-platform` | one area |
| `npm run test:coverage` | v8 coverage (text summary, HTML and JSON in `coverage/`); reported only, CI has no threshold |
| `npm run typecheck`, `npm run lint`, `npm run lint:design` | types, ESLint, design-system lint |
| `npm run wp:up` then `npm run test:wordpress` | WordPress plugin E2E against Docker |

## Layout and conventions

- Tests sit next to the code in a `__tests__/` folder and end in `.test.ts`. A `.test.tsx` file, or a test outside `__tests__/`, is not picked up by the config.
- Prefer testing pure functions (policy, pricing, parsing, SQL builders). Where code needs a database, use `fakeSupabase`: it records each query's table, select and filters and lets the test answer, so a test can assert that a lookup was scoped by `workspace_id` rather than trusting a canned row. `fakeRedis` records command names so tests can count round trips.
- `vi.mock` is used sparingly (about 20 files), mostly to stub a module boundary such as the Supabase admin client or a vendor call.
- Coverage includes `src/**/*.{ts,tsx}`.

## What is covered (by area)

| Area | Examples |
|---|---|
| Tenancy and auth | `src/lib/__tests__/route-auth.test.ts` (every service-role route has an auth helper), `tenancy.test.ts`, `workspace-context.test.ts`, `app-owner.test.ts`, `src/lib/auth/__tests__/` (Google sign-in state, membership claims, MFA state) |
| Agent runtime | `src/lib/agent-platform/core/__tests__/` (idempotency, tool output caps, model output, turn results), `insight/` and `scoring/` arithmetic |
| Credits and billing | `src/lib/services/__tests__/` (pricing, credit gate, usage recording, web-data metering) |
| Security | `src/lib/security/__tests__/` (safe-fetch, safe-redirect, outbound-targets, app-origin), `capture-error.test.ts`, `log.test.ts`, `src/lib/crypto/__tests__/` |
| Tinybird | `src/lib/tinybird/__tests__/` (pipe params, including the Python-builtin name guard; project check; tenancy; slice commits; deletes; SQL) |
| Features | site health (8 files), AI traffic (7), AI visibility, shopping, WordPress signature vector, tables and enrichment, content ideas, API registry, channels |

Paid features keep their tests beside their own code.

Not covered by unit tests on purpose: React components, live model output, and route handlers end to end.

## Fresh install, every night

`.github/workflows/fresh-install.yml` installs Orchly on Docker the way a new self-hoster does, in
the public repository each night (and on demand from the Actions tab): an empty Supabase from the
CLI's local stack, then `create-orchly` from the checkout, which writes the `.env` and applies the
schema and seed. The stack is built from source and must report healthy at `/api/health`; the first
signup must become the install's owner and a second one must be refused. When it fails, the job
prints the app's logs.

## Checks against real systems (run by hand)

- `scripts/tinybird/check-project.ts` (also in CI) and `scripts/tinybird/drift-check.ts`.
- npm run schema-health (`scripts/schema-health.ts` against `scripts/schema-health.baseline.json`).
- `scripts/perf/`: performance harness. `auth-setup.mjs` mints a session for `PERF_USER_EMAIL` on your development project; the other scripts time pages with it.

## WordPress end to end

- `wordpress-plugin-dev/docker.sh up` starts WordPress + MariaDB with Yoast, Rank Math, AIOSEO, SEOPress, The SEO Framework, ACF and several unsupported SEO plugins installed (tests enable them one at a time) and the plugin bind-mounted.
- Suites in `wordpress-plugin-dev/e2e/`: auth, security, permissions, content, gutenberg, acf, changes, seo-output, seo-unsupported, redirects-robots, queue, tracking, overview-ui, admin-updates, uninstall, against a mock Orchly (`mock-orchly.ts`).
- CI matrix: WordPress 6 on PHP 8.2 and 7.4, plus PHP lint on 7.4 to 8.4, WPCS and PHPStan (`.github/workflows/wordpress-plugin.yml`).

## Things to check

- A new test file is actually collected: `npx vitest list | grep <name>`.
- The route-auth test fails when a new route uses a service-role client without a resolver; fix the route, do not widen the allowlist.

## Gotchas and decisions

- No test touches the network or a real Supabase or Tinybird; code that needs real data is checked by scripts instead.
- The migration replay in CI (`supabase db start`) is the test for migrations; there are no SQL unit tests.
- Coverage is informational; do not add a threshold that rewards mock-heavy tests.

## Key files

- `vitest.config.mts`, `src/lib/__tests__/fake-supabase.ts`, `src/lib/cache/__tests__/fake-redis.ts`
- `src/lib/__tests__/route-auth.test.ts`
- `wordpress-plugin-dev/docker.sh`, `wordpress-plugin-dev/e2e/vitest.config.mts`
