# Database (Supabase Postgres)

Postgres holds everything the product edits: tenancy (orgs, workspaces, members), configuration, prompts, brands, boards and documents, agent runs, credits, encrypted credentials, and the operational state of every sync. Analytics that the product counts live in Tinybird (see `docs/platform/tinybird.md`).

## Where it lives

- Project `<project-ref>`, Postgres 17, us-west-1. Auth, Storage and Realtime run in the same project.
- Schema: `supabase/migrations/` (the only source of truth).
- Local config: `supabase/config.toml` (max rows 1000, extra search path public and extensions).
- Generated types: `src/types/database.ts` (`npm run db:types`, never edited by hand).
- Clients: `getSupabaseAdmin()` in `src/lib/supabase/lazy-admin.ts` (service role, bypasses RLS, server only); route auth in `src/lib/supabase/api-auth.ts`; browser and server session clients elsewhere in `src/lib/supabase/`.
- Regression checks: `scripts/schema-health.ts` (`npx tsx scripts/schema-health.ts`, baseline `scripts/schema-health.baseline.json`).

## How schema changes work

1. **Baseline.** `20260929000000_baseline.sql` builds the whole schema on an empty database; `20260929000001_baseline_platform_objects.sql` adds what a schema dump cannot capture (auth triggers, Storage buckets and policies, pg_cron jobs, and the grants of functions that take an extension's type). Every later change is an ordinary migration after these two.
2. **New change.** Add a file `supabase/migrations/` named with a UTC timestamp prefix and a short name, then apply it with `supabase db push` (linked project). **Never** apply schema with the Supabase MCP apply-migration tool or the dashboard SQL editor: the change would not be in the files and the next replay or push diverges.
3. **CI** (`.github/workflows/tests.yml`, job "Migrations replay") runs `supabase db start`, which rebuilds the database from the migration files alone, and fails if any migration errors or the applied count differs from the file count.
4. After a push, run `npm run db:types` and commit `src/types/database.ts`.
5. Deploy order: a migration that adds something the app needs goes first; one that drops something goes after the app stops using it.

## Rules for new objects

- **RLS on every table.** Policies scope rows to the caller's workspaces, usually with `workspace_id in (select get_user_workspaces())`. Write `(select auth.uid())` and `(select auth.role())`, never bare `auth.uid()`: the subquery becomes an InitPlan evaluated once per statement instead of once per row (advisor lint auth_rls_initplan). Keep one permissive policy per table, command and role (lint multiple_permissive_policies); do not add "service role" policies, the service role has BYPASSRLS.
- **Service-role-only tables** have RLS on and no policies by design, marked in their table comment ("Service role only"): `admin_audit_log`, `agent_results`, `agent_run_sources`, `agent_tool_calls`, `bing_crawl_daily`, `bing_pages`, `bing_sync_status`, the `chat_state_*` tables, `dataforseo_cache`, `domain_authority`, `domain_contacts`, the `growth_*` tables, `instance_settings`, `keyword_facts`, `lifecycle_email_log`, `oauth_clients`, `org_limit_overrides`, `outreach_inbox_secrets`, `page_content`, `page_outbound_links`, `seo_coverage`, `usage_feature_catalog`. They also carry no grants for anon or authenticated (`20261128062049_d33_unused_functions_and_grants.sql`), so a policy added by mistake exposes nothing. A new table of this kind needs `revoke all on table ... from authenticated` in its migration: default privileges still grant every new table to authenticated.
- **Nothing for anon.** The publishable key is public, so the anon role holds no grant in `public` except SELECT on `subscription_plan_base` and `subscription_plan_prices` (plan prices shown before signup), and default privileges give new tables and sequences nothing for anon. Policies name `to authenticated`, never the default `public`. A logged-out page that needs data calls a SECURITY DEFINER function granted to anon, as the invitation page does with `get_invitation_details`.
- **Grant EXECUTE explicitly.** Default privileges give new functions no EXECUTE for anon or authenticated. Grant each new function to exactly the roles that call it (authenticated for browser RPCs, service role for server-only).
- **Pin search_path.** Every function gets set search_path = public, extensions (or an empty path with fully qualified names). SECURITY DEFINER without it lets a caller shadow objects. The security advisor must stay clean of function_search_path_mutable findings.
- **updated_at** is set by one shared trigger function, `update_updated_at_column()`: `create trigger <table>_touch before update on public.<table> for each row execute function public.update_updated_at_column();`. Do not write a per-table copy (`20260930002000_shared_updated_at_trigger.sql` removed nine, `20261128062051_shared_updated_at_growth.sql` the last). A trigger that does more than set the timestamp (`comments_touch`, `perception_prompts_cap`) keeps its own function.
- **Dropping a function** follows expand and contract like a column: remove the last caller first, ship it, and drop the function in a migration of a later release, so a rolled-back app still finds it. Check triggers, policies, views, defaults, indexes, pg_cron and other function bodies as well as the code before calling it unused.
- **Prefer SECURITY INVOKER.** Use DEFINER only when a function must read across tenants or tables the caller cannot, and then check membership inside it.
- **Views** that aggregate across tenants (`credit_balance`, `provider_volume`, `workspace_ai_spend`) are revoked from anon and authenticated.
- **PostgREST caps selects at 1,000 rows.** Server code that needs every row pages with `fetchAllPages` (`src/lib/supabase/fetch-all.ts`) or counts in SQL.

## Seed (fresh installs)

`supabase/seed.sql` runs after the migrations on a database that is being created (`supabase db reset`, `supabase start`, a self-hosted install's first boot; `[db.seed]` in `supabase/config.toml`). It never runs on Orchly Cloud and must stay safe to run twice: every insert is `on conflict do nothing` or `where not exists`. It holds only reference rows the app reads but no user creates, never customer data, Orchly business data or secrets.

| Rows | Why the app needs them |
|---|---|
| `instance_settings` (one row, edition `community`) | `org_limits_internal` reads it before any subscription, so a self-hosted org has no plan limits (only the optional operator caps in that row). It replaces plan rows: a community install has no `subscription_plan_base` or `subscription_plan_prices` rows, which are Orchly Cloud pricing. |
| `usage_feature_catalog` (37 active features) | Mirrors `USAGE_FEATURES` in `src/lib/services/usage-features.ts`; the spend views join usage to it. Production also keeps inactive rows for historical names, which a fresh install has no use for. |
| Built-in `agents` (8 rows, `workspace_id` null) | The agents that predate the baseline (the assistant, the article, link, translation, meta, outreach and Site Health agents). The other built-in agents come from their own migrations. Each row is an anchor (id, name, icon, inputs, outputs); instructions and access come from the paid agent code. |

Not seeded on purpose: Polar products and plans (`billing_addon_products`, `subscription_plan_*`), `oauth_clients` (registered per server at runtime), Growth OS (`growth_*`, Orchly's own marketing data) and every cache table.

A new reference row (a feature in the catalog, a built-in agent) goes in a migration, guarded with `where not exists`, so existing installs and fresh ones both get it. The seed holds only rows that no migration creates, because they predate the baseline (which has no rows).

## Auth and the JWT hook

- Signup triggers on `auth.users`: `on_auth_user_created` (`handle_new_user`: org, membership, first workspace, empty brand profile), `create_profile_on_signup`, `trigger_create_email_preference`.
- `custom_access_token_hook` adds claims `workspace_ids`, `workspace_admin_ids` and `org_ids` (at most 50 each). EXECUTE is granted only to the auth server's role (supabase_auth_admin). It is active only after enabling it in the dashboard (Authentication > Hooks > Custom Access Token).
- The app uses the claims only to allow, never to deny (`src/lib/auth/membership-claims.ts`). A removal or role change stamps `wsrev:{userId}` in Redis; tokens issued before the stamp are not trusted. Without Redis the claims are ignored.

## Scheduled work inside Postgres (pg_cron)

| Job | Schedule | What |
|---|---|---|
| `deactivate-expired-trials` | `0 * * * *` | `deactivate_expired_trials()` |
| `grant-due-plan-credits` | `5 * * * *` | `grant_due_plan_credits()` |
| `workspace-tracking-billing-sync` | `30 3 * * *` | `sync_workspace_tracking_for_billing(15)`: sets `workspaces.tracking_mode` for unpaid or cancelled orgs |
| `purge-cron-run-history` | `20 2 * * *` | keep 7 days of `cron.job_run_details` |
| `prune-global-knowledge` | `20 4 * * 0` | `prune_global_knowledge(30)` |
| `prune-agent-run-sources` | `40 4 * * *` | delete `agent_run_sources` older than 30 days |
| `prune-ai-prompt-execution-dlq` | `50 4 * * *` | `prune_by_age`, 30 days |
| `prune-ai-prompt-executions` | `10 5 * * *` | `prune_by_age`, 180 days |
| `prune-usage-events` | `30 5 1 * *` | `prune_by_age`, 13 months |

`prune_by_age` (table, column, keep, batch size, max batches) is a procedure (so it can COMMIT between batches), called with `call` by pg_cron, EXECUTE for the service role only. Use it for any new retention job.

## Realtime

The realtime publication (supabase_realtime) carries only `records` (board rows) and `comments`. Add a table only when a screen subscribes to it; every published table costs WAL decoding.

## Things to check

```sql
select jobname, schedule, active from cron.job order by jobname;
select jobid, status, start_time from cron.job_run_details where status <> 'succeeded' order by start_time desc limit 20;
select tablename from pg_publication_tables where pubname = 'supabase_realtime';
-- Tables without RLS (healthy: none)
select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
-- Functions callable by anon (healthy: only get_invitation_details, for the pre-login invitation page)
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');
```

Also run the Supabase security and performance advisors after every migration batch, and `npx tsx scripts/schema-health.ts`.

## Gotchas and decisions

- Region split: Vercel runs in iad1 and Postgres in us-west-1, about 150 ms per round trip (~320 ms per Supabase call measured). Batch reads, avoid serial queries in loops, and cache membership.
- `.single()` inside loops and bare selects past 1,000 rows caused real incidents (scheduler slowness, under-counted snapshots).
- `workspaces.tracking_mode` (`live` or `paused`, reason in `tracking_paused_reason`) is the one switch scheduled producers obey; do not invent a second gate. Exception today: `ga4-daily-sync` does not check it.
- Triggers that relabel per row can multiply work on bulk writes; prefer statement-level triggers with transition tables (as `workspace_brand_aliases_relabel_branding` does).

## Key files

- `supabase/migrations/20260929000000_baseline.sql`, `supabase/migrations/20260929000001_baseline_platform_objects.sql`
- `supabase/migrations/20260929000000_baseline.sql` (the schema, including `custom_access_token_hook` and `prune_by_age`)
- `src/lib/supabase/lazy-admin.ts`, `src/lib/supabase/api-auth.ts`, `src/lib/auth/membership-claims.ts`
- `scripts/schema-health.ts`, `.github/workflows/tests.yml`
