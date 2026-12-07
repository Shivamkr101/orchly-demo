# Contributing to Orchly

These are the conventions the codebase follows. New code must follow them, and code that is touched
should move toward them. CI enforces the parts a tool can check.

## Before you open a pull request

```bash
npx tsc --noEmit -p tsconfig.json   # types, strict
npm run lint                        # zero errors
npx vitest run                      # unit tests
```

## Editions

Everything here outside `ee/` is the community edition (AGPL-3.0). Orchly's paid features live in
`ee/` under the Orchly AI Enterprise License and are not published: the public repository
(github.com/orchly-ai/orchly) is generated from Orchly's own repository without `ee/`, without
`*.ee.*` files and without Orchly Cloud's operations, and passes the same checks on its own.

- Community code never imports paid code. Paid features plug in through the registries in
  `src/lib/edition` and the entry files at the top of `ee/` (`ee/server.ts`, `ee/client.ts`, ...).
- A paid URL keeps its file in `src/app` as a `route.ee.ts` / `page.ee.tsx` entry that only
  re-exports from `ee/` (`@ee/*`). Without `ee/`, Next.js does not treat those files as routes.
- Public files never name a file inside `ee/`, and docs for paid features live in `ee/docs/`
  (`src/lib/__tests__/public-boundary.test.ts` and `npm run docs:check` enforce both).
- One database schema and one analytics schema serve every edition: migrations, Tinybird and the
  ClickHouse schema define the tables paid features use too, but never paid logic such as prompts,
  agent instructions or scoring rules.
- Commit messages are published with the public tree. Write them for outside readers.
- `NEXT_PUBLIC_ORCHLY_EDITION=cloud` builds Orchly Cloud; unset builds the community edition
  (`src/lib/edition`).
- Every feature in the community edition must work on Docker, Vercel and Cloudflare.

Pull requests go to the public repository. A maintainer applies them to Orchly's repository, and
they come back to the public one with the next sync, credited to their author. Your first pull
request asks you to accept the Contributor License Agreement (`CLA.md`) with a comment: paid
features are built on the same code, and the AGPL alone does not allow that.

## Layout

```
src/app/              routes and pages only; no business logic in route files
src/components/<f>/   React for feature <f>; data through the feature's query hooks
src/lib/<f>/          domain logic and data access for feature <f> (server-only)
src/lib/<vendor>/     one client per external API (brightdata, tinybird, ...)
src/lib/{url,dates,http,cache,rate-limit,log}   shared primitives, one module each
```

Files are kebab-case. Components are PascalCase, hooks are `useX`. Names describe what a thing is,
never its history: no `V2`, `new`, `simplified`, `unified`, `legacy` in names.

## Types

- Database access takes `Db` (`SupabaseClient<Database>`), never a bare `SupabaseClient`.
- No `any` in `src/lib` or `src/app/api`. Use `unknown` and parse with zod at every boundary: request
  bodies, JSON columns, vendor responses and analytics rows.
- `catch (e)` and read it with `errorMessage(e)`; an empty catch needs a one-line reason.

## API routes

- Define every app route with `route()` (`src/lib/route/index.ts`). It authenticates, checks
  membership of the workspace the request names and hands the handler the verified id, validates
  query, body and path params with zod, and answers errors as `{ error, code }`. The public API
  (`src/lib/api`) keeps its own `{ error: { code, message } }` envelope.
- Refuse by throwing `RouteError(status, message)` or an `OpError`. Never return a database or vendor
  error message to the browser; unexpected errors are logged and answered 500.
- Never check membership with your own `workspace_members` query. Outside `route()` (pages, server
  actions) use `requireMember` (`src/lib/auth/require-member.ts`).
- Success responses return the data itself, without `{ success: true }` wrappers.
- Work that can take longer than a few seconds runs as an Inngest function, not inside the request.

## Logging and errors

- Use `log` from `@/lib/log`, with `workspace_id` or `run_id` on child loggers. No `console.*`
  outside `scripts/`.
- `log` is server-only. In browser code a failure the person sees is a toast and needs nothing more;
  one worth recording that they do not see goes to `posthog.captureException(err, { source })`.
- Never log secrets, tokens, URLs that carry tokens, or personal data such as email addresses.
- Throw typed errors from domain code instead of passing error strings up through several layers.

## Async

- No fixed sleeps to wait for state. Wait on a signal, or poll with a bounded helper.
- Retry only idempotent calls, through one shared retry helper.

## Comments

A comment explains **why** the code is the way it is, or an invariant the code cannot express.

- Don't narrate what the next line does, restate a type, or record history ("used to", "now",
  "fixed", dates, incident write-ups, ticket or conversation references).
- No emoji, banners or decorative separators. File headers are five lines or fewer.
- Longer design notes belong in `docs/`.
- Never name customers or quote their data in code, comments, tests or fixtures. Use fictional brands
  (`Acme`, `example.com`).

## Database

`supabase/migrations/` is the only source of truth for the schema, and the same migrations build
self-hosted installs that hold real data. Every migration must:

- build the full schema from an empty database;
- never lose data: add the new shape, copy data into it, switch the code, and drop the old shape in
  a later release;
- never be edited after it has been applied anywhere;
- keep one schema for every edition (tables for `ee/` features exist everywhere and stay empty in
  the community edition).

New functions are granted to the service role only (`revoke execute ... from public, anon,
authenticated`). A `security definer` function that signed-in users call from the browser must
check the caller itself, and goes in `scripts/db/signed-in-definer-functions.txt`; CI fails on any
other one they can reach.

Names for new tables and columns:

- Tables are plural and start with their feature (`site_health_crawls`, `gsc_pages`).
- Timestamps end in `_at` (`synced_at`, `expires_at`); a calendar day without a time ends in `_date`.
- Booleans read as a yes/no: an adjective or participle when one exists (`enabled`, `verified`,
  `archived`), otherwise `is_` or `has_` (`is_default`, `has_map_results`).
- Older columns that break these rules stay as they are. Renaming a column means a copy and two
  releases for every install, which only a real bug justifies.

## Feature flags

A feature that has been switched off for more than 30 days is removed.
