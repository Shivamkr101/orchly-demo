# Organic Traffic

Classic search and site analytics in one place: Google Search Console (clicks, impressions, CTR, position by query, page, country, device), Google Analytics 4 (sessions, conversions, revenue, events) and Bing Webmaster (search performance, crawl and index). Customers can slice by branded vs non-branded terms, topic clusters and content groups, and the Indexing tab shows which pages Google and Bing have indexed.

## Where it lives

- UI: `/[workspaceSlug]/organic` and `/[workspaceSlug]/organic/[tab]`, tabs `dashboard`, `indexing`, `settings`. Components in `src/components/organic/` (`OrganicTrafficView.tsx`, `OrganicIndexingTabs.tsx`, `gsc/`, `bing/`, `unified/`). Connections are made in Settings integrations (`src/components/settings/integrations/`) and in onboarding.
- API: `src/app/api/organic/` (`gsc/*`, `bing/*`, `combined/*`, `overview`, `status`, `indexing/run`) and `src/app/api/analytics/ga/*` (GA4 reads and `/api/analytics/ga/backfill`).
- Libraries: `src/lib/gsc/` (client, ingest, read, segments, inspection), `src/lib/ga4/`, `src/lib/bing/`, `src/lib/organic/` (views, combined, status, sync-state), `src/lib/tinybird/commits.ts`.
- Jobs: `src/inngest/gsc-sync.ts`, `src/inngest/ga4-tinybird-sync.ts`, `src/inngest/bing-sync.ts`, `src/inngest/gsc-indexing.ts`.

## How it works

1. **Connect.** OAuth goes through `/api/integrations/oauth/start` and `/callback` (see the integrations doc); tokens live on a `connections` row with `provider` `google_search_console`, `google_analytics` (property in `connections.config.property_id`) or `bing_webmaster_tools`. The chosen GSC site is in `gsc_site_configs`, Bing sites in `bing_site_configs`.
2. **First backfill.** On connect the UI calls `/api/organic/gsc/backfill` or `/api/analytics/ga/backfill`, which send `gsc/backfill.requested` / `ga/backfill.requested` (with `manual`, which also clears a give-up counter). The daily cron also self-heals: a site or property with no successful sync gets a full backfill.
   - GSC: 12 months, one `gsc/site.sync` per day, newest first, `dataState: 'final'`.
   - GA4: 14 months in 14-day chunks of `ga/property.sync`, newest first.
3. **Daily re-sync.** `gsc-daily-sync` (04:00 UTC) sends one `gsc/site.sync` per day for the trailing window (days 2 to 6 ago, `dataState: 'all'`, since Google revises recent days). `ga4-daily-sync` (05:00 UTC) sends one `ga/property.sync` per property for the trailing window (days 2 to 5 ago). `bing-daily-sync` (06:00 UTC, or `bing/sync.requested` from `/api/organic/bing/run`) sends one `bing/site.sync` per site; Bing returns its full trailing window in one call.
4. **Worker writes.** `syncSiteRange` (`src/lib/gsc/ingest.ts`) fetches three shapes: the cube [date, query, page, country, device] into `gsc_facts`, accurate totals into `gsc_totals_daily`, and per-page totals into `gsc_page_daily` (the cube drops anonymised queries, so per-page clicks must come from their own request). GA4 (`src/lib/ga4/ingest.ts`) writes `ga_traffic_daily`, `ga_events_daily`, `ga_breakdowns_daily`.
5. **Versioned commit.** Every write appends with one fresh `ingested_at`, waits for Tinybird to confirm, then writes one `slice_commits` row per (datasource, day), including days with zero rows. Readers keep only the committed version, so re-syncs replace, partial syncs are never read, and nothing is deleted.
6. **Bookkeeping.** Success or failure goes to `gsc_sync_status` / `ga_sync_status` (`consecutive_failures`, `last_sync_date` only advances); Bing to `bing_sync_status`. A site with no success and 20 or more consecutive failures (`GIVE_UP_AFTER_FAILURES`) is skipped by the scheduler until a manual backfill. 401/403/404 from Google fail the run without retries.
7. **Cache refresh.** A successful GSC sync bumps the `organic` and `pages` data versions.
8. **Read.** Routes in `src/lib/organic/views.ts` call pipes: totals pipes (`gsc_kpis_totals`, `gsc_timeseries_totals`) when no query or page filter applies, facts pipes (`gsc_kpis_facts`, `gsc_timeseries_facts`, `gsc_dimension`) when one does. Bing reads (`bing_kpis_totals`, `bing_dimension`) and GA4 reads (`ga_kpis_totals`, `ga_dimension_breakdown`, `ga_events`) are parallel; `combined_dimension` merges engines.
9. **Segments.** Branded terms (`gsc_branded_keywords`), topic clusters (`gsc_topic_clusters`) and content groups (`gsc_content_groups`, URL rules) are edited in Organic settings (`/api/organic/gsc/settings`), cached in Redis per workspace (`src/lib/gsc/segments.ts`) and passed to the facts pipes as parameters; nothing is stamped on the facts.
10. **Indexing tab.** `gsc-indexing-scheduler` (05:00 UTC) or `/api/organic/indexing/run` sends `gsc/indexing.sync`. The worker picks URLs from `sitemap_urls` by priority (never inspected, then problem states daily, then indexed monthly or weekly when quota allows), inspects up to 2,000 a day in chunks of 40 via the URL Inspection API, upserts `gsc_pages` and snapshots state counts into `gsc_indexing_daily`. Single-URL inspection is synchronous in `/api/organic/gsc/inspect`. Bing indexing reads `bing_pages` and `bing_crawl_daily`.

## Data

- Postgres config and state: `connections`, `gsc_site_configs`, `gsc_sync_status`, `ga_sync_status`, `ga_property_conversion_events`, `bing_site_configs`, `bing_sync_status`, `bing_pages`, `bing_crawl_daily`, `gsc_pages`, `gsc_indexing_daily`, `gsc_branded_keywords`, `gsc_topic_clusters`, `gsc_content_groups`, `sitemap_urls`.
- Tinybird GSC: `gsc_facts`, `gsc_totals_daily`, `gsc_page_daily` (ReplacingMergeTree, committed-version reads), `gsc_facts_by_page` (fed by `mv_gsc_facts_by_page`, reads `gsc_facts` commits).
- Tinybird GA4: `ga_traffic_daily`, `ga_events_daily`, `ga_breakdowns_daily`.
- Tinybird Bing: `bing_totals_daily`, `bing_query_daily`, `bing_page_daily`: appended every sync with no commit; must be read with FINAL.
- `slice_commits`: one row per (workspace, datasource, source key, date) per completed write. No TTL; GSC, GA4 and Bing data never expire.
- `page_daily` (built hourly by the `page_daily_copy` copy pipe from committed GSC and GA4 slices) feeds Page 360.

## Background jobs

| Inngest id | Trigger | Concurrency |
|---|---|---|
| `gsc-daily-sync` | cron `0 4 * * *` | none |
| `gsc-backfill` | `gsc/backfill.requested` | none |
| `gsc-site-sync` | `gsc/site.sync` | 5, throttle 120/min, 4 retries |
| `ga4-daily-sync` | cron `0 5 * * *` | none |
| `ga4-backfill` | `ga/backfill.requested` | none |
| `ga4-property-sync` | `ga/property.sync` | 4, throttle 60/min, 4 retries |
| `bing-daily-sync` | cron `0 6 * * *` or `bing/sync.requested` | 1 |
| `bing-site-sync` | `bing/site.sync` | 1 |
| `gsc-indexing-scheduler` | cron `0 5 * * *` | none |
| `gsc-indexing-sync` | `gsc/indexing.sync` | 3 |

## External services / models

Google Search Console API (search analytics, URL Inspection: 2,000 a day and 600 a minute per property), GA4 Data API (`runReport`), Bing Webmaster API (OAuth). No models.

## Things to check

```sql
-- Sync health per source (failed rows with old last_sync_date need a reconnect)
select 'gsc' src, sync_status, count(*), max(last_sync_date) from gsc_sync_status group by 1,2
union all select 'ga', sync_status, count(*), max(last_sync_date) from ga_sync_status group by 1,2;
-- Sites the scheduler has given up on
select workspace_id, site_url, consecutive_failures, error_message from gsc_sync_status
where last_successful_sync is null and consecutive_failures >= 20;
-- Indexing snapshots landing
select site_url, max(date) from gsc_indexing_daily group by 1;
```

Tinybird: `tb --cloud sql "SELECT datasource, max(date), count() FROM slice_commits GROUP BY datasource"` should show recent dates for each GSC and GA4 datasource.

## Gotchas and decisions

- Never delete to re-sync GSC or GA4. Deleting used to queue behind Tinybird's three delete slots and failed with 429s. Every new reader of these tables must include the `slice_commits` filter; `src/lib/tinybird/__tests__/tenancy.test.ts` enforces it.
- Bing is different: no commits, so FINAL is mandatory (without it clicks read 23 to 53% high).
- One GSC event per day, not per window: a day of the cube is already the largest unit a job can handle for big sites.
- The give-up rule exists because one unreadable site hit 3,878 failures and re-queued ~366 jobs a night.
- The GSC, Bing, GA4 and indexing crons skip workspaces whose `tracking_mode` is not `live` (`filterTrackableWorkspaces`). Backfills on connect are not filtered.
- `functions.ts` comments say GSC backfill is 6 months weekly; the code does 12 months per day.

## Key files

- `src/inngest/gsc-sync.ts`, `src/inngest/ga4-tinybird-sync.ts`, `src/inngest/bing-sync.ts`, `src/inngest/gsc-indexing.ts`
- `src/lib/gsc/ingest.ts`, `src/lib/ga4/ingest.ts`, `src/lib/bing/ingest.ts`, `src/lib/tinybird/commits.ts`
- `src/lib/gsc/segments.ts`, `src/lib/organic/views.ts`, `src/lib/organic/sync-state.ts`
- `tinybird/datasources/slice_commits.datasource`, `tinybird/copies/page_daily_copy.pipe`
