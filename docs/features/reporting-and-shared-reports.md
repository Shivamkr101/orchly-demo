# Reporting and Shared Reports

Two ways customers get their numbers out of Orchly without logging in: **shared reports** (a public, slide-style web report behind an unguessable link, with a PDF download) and **snapshot emails** (a weekly performance email for paying customers, a daily one during the first two weeks for orgs without a plan).

## Where it lives

- Report builder UI: `/[workspaceSlug]/reporting` (`src/app/[workspaceSlug]/reporting/page.tsx`): list, create (title, period, sections), deactivate.
- Public report: `/share/[token]` (`src/app/share/[token]/`: `page.tsx`, `sections/`, `useSlideNavigation.ts`).
- API (public, token-gated): `/api/shared-reports/[token]` (report metadata, branding, view count), `/api/shared-reports/[token]/data` (all section data), `/api/shared-reports/[token]/pdf` (PDF).
- Snapshot emails: `src/inngest/snapshot-emails.ts`, template `src/emails/snapshot.tsx`, unsubscribe page `/unsubscribe`.

## How it works

### Shared reports

1. **Create.** The reporting page inserts a `shared_reports` row directly with the browser client (RLS): `report_type = 'multi'`, `time_period` (`last_30_days`, `last_90_days`, `this_month`, `last_month`, `custom` with `start_date`/`end_date`), `included_sections` (`ai_search`, `organic_search`, `social_listening`) and `title`. A trigger (`set_share_token`, using `generate_share_token`) fills `share_token`.
2. **Open.** `/share/[token]` calls `/api/shared-reports/[token]`, which uses the admin client to find an `is_active` row with that token, rejects it if `expires_at` has passed, increments `view_count` (at most once per viewer a day: a keyed hash of the report and IP in Redis, `src/lib/reports/shared/views.ts`), and returns organization branding and the brand profile.
3. **Data.** `/api/shared-reports/[token]/data` resolves the report again from the token (`findSharedReport`, shared by all three public routes) and builds each included section in `src/lib/reports/shared/` (`load.ts` assembles a `ReportData`, `src/lib/reports/report-data.ts`):
   - AI search: `getWorkspaceAnalytics` (`src/lib/ai-visibility/tinybird-analytics.ts`) plus pipes `executions_by_topic`, `comparison_matrix_topic`, `citations_breakdown`, `citations_by_platform`, `top_cited_urls`, `fanout_by_query`, `brand_execution_mentions`, `citation_mentions_for_brand`; Postgres `workspace_brands`, `ai_topics`, `ai_competitors`, `ai_prompt_executions` (counts in range), answer bodies from Storage.
   - Organic search: `getSiteDaily`, `getPageMetrics`, `getQueryMetrics` from `src/lib/gsc/read.ts` for the site in `gsc_site_configs`.
   - Social listening: `social_listening_thread_mentions`.
   The workspace id always comes from the report row, never from the request.
4. **PDF.** `/api/shared-reports/[token]/pdf` launches headless Chrome (`puppeteer-core` with `@sparticuz/chromium` on Vercel), opens `/share/[token]?pdf=true` once to count slides, screenshots each slide (`&slide=i`) and stitches them into one PDF with `pdf-lib`. Renders are limited to 3 per report and 6 per IP address in 10 minutes (`limitWindow`).
5. **Revoke.** Deactivating sets `is_active = false`; the link then stops resolving. Old reports that include the retired `keyword_rank` section keep its label and show no slide for it.

### Snapshot emails

1. `weekly-snapshot-emailer` (Mondays 09:00 UTC): last 7 days vs the 7 before, for the first workspace with `tracking_mode = 'live'`. A self-hosted install sends it to each organization's owner; Orchly Cloud sends it to each active subscription's checkout email. It does nothing without `RESEND_API_KEY`.
2. Orchly Cloud also sends a daily version to new organizations without a plan.
3. Each fans out one `snapshot-email/send` per org; `snapshot-email-send` (concurrency 1, 3 retries) checks opt-outs with `should_send_snapshot_email` (reads `email_preferences`), reads AI visibility numbers via `getWorkspaceAnalytics`, renders the template and sends with Resend.

## Data

- `shared_reports`: `share_token`, `workspace_id`, `organization_id`, `primary_brand_id`, `time_period`, `start_date`, `end_date`, `included_sections`, `is_active`, `expires_at`, `view_count`, `created_by`.
- `email_preferences`: per-user email opt-outs used by snapshot emails.
- Reads across AI visibility (Tinybird events and Storage `ai-responses`), GSC (Tinybird GSC facts), social listening tables.

## Background jobs

| Inngest id | Trigger | Concurrency |
|---|---|---|
| `weekly-snapshot-emailer` | cron `0 9 * * 1` | 1 |
| `daily-trial-snapshot-emailer` | cron `0 9 * * *` | 1 |
| `snapshot-email-send` | `snapshot-email/send` | 1, 3 retries |

## External services / models

Resend (email), headless Chromium on Vercel (PDF). No models.

## Things to check

```sql
-- Active shared links and their use
select count(*) filter (where is_active) active, sum(view_count) views, max(created_at) from shared_reports;
-- Shared links that point at paused workspaces (their data stops moving)
select r.id, w.tracking_mode from shared_reports r join workspaces w on w.id = r.workspace_id
where r.is_active and w.tracking_mode <> 'live';
```

- A share link should load with no session; `/api/shared-reports/[token]` returns an error for an inactive or unknown token.
- Inngest: each Monday's `weekly-snapshot-emailer` run should show one `snapshot-email/send` per organization with a live workspace (per paying org on Orchly Cloud).

## Gotchas and decisions

- The share token is the only credential. Anyone with the link sees the report; revoke by deactivating. Routes use the admin client, so every query must stay pinned to the row's `workspace_id`.
- Custom date ranges can reach past the 180-day retention of `ai_prompt_executions`; execution counts for older ranges come back low while Tinybird still has the events.
- The PDF route is the heaviest request in the app (a browser per call) and is not cached.
- Emails pick the org's first live workspace so demo or outreach workspaces are never reported on.

## Key files

- `src/app/[workspaceSlug]/reporting/page.tsx`
- `src/app/api/shared-reports/[token]/route.ts`, `src/app/api/shared-reports/[token]/data/route.ts`, `src/app/api/shared-reports/[token]/pdf/route.ts`
- `src/lib/reports/shared/` (`find.ts`, `load.ts`, `citations.ts`, `visibility.ts`, `queries.ts`, `recommendations.ts`, `sections.ts`), `src/lib/reports/report-data.ts`
- `src/app/share/[token]/page.tsx`
- `src/inngest/snapshot-emails.ts`, `src/emails/snapshot.tsx`
