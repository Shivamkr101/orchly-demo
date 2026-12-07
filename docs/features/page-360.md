# Page 360

One table of every page on the customer's site with everything Orchly knows about it: Search Console clicks, impressions and position, GA4 sessions, conversions and revenue, AI crawler and assistant visits, AI citations, and Site Health issues, each with the change against the previous period. A drawer opens one page in full (series, queries, citations, bots, audit, content). The UI is called **Page 360**; the code calls it `pages`.

## Where it lives

- UI: `/[workspaceSlug]/page-360` (`src/components/pages/PagesView.tsx`, `PagesFilters.tsx`, `PageDrawer.tsx`, `queries.ts`).
- API: `/api/pages` (table), `/api/pages/folders` (folder tree), `/api/pages/page` (drawer payload), `/api/pages/page/series` (chart at one grain). Paid editions add a route that adds a page to the Site Health audit.
- Libraries: `src/lib/pages/server.ts` (filters to pipe params, cached reads, workspace context), `src/lib/pages/fields.ts` (fields, operators and quick filters shared by table, filter builder and API), `src/lib/pages/detail-server.ts` and `src/lib/pages/detail.ts` (drawer payload, also the `get_page` agent tool).
- Agent and MCP: `list_records` (kind pages) and `inspect` (kind page), operations in `src/lib/ops/records/pages.ts`.

## How it works

1. **Rollup.** The `page_daily_copy` copy pipe (Tinybird, hourly at :07) rebuilds `page_daily`: one row per (workspace, date, host, path) with GSC clicks, impressions and position sum from `gsc_page_daily` and GA4 sessions, users, engaged sessions, views, key events and revenue from `ga_breakdowns_daily`. It uses `slice_commits` as its dirty list (slices committed recently and not yet rebuilt), so it only rebuilds what changed.
2. **Host join.** GA4 only knows a path, so its rows have `host = ''`. Reads keep `host IN ('', <primary domain>)` and group by path, which joins GA4 onto the site's GSC rows.
3. **Table read.** `/api/pages` validates filters against `fields.ts` and makes one call to the `pages` endpoint, which returns filtered, sorted, paged rows plus the total, both periods from the same scan. AI traffic per page comes from `ai_traffic_page_daily`; AI citations are counted live from `events_citations`; health columns come from the latest Site Health crawl's `audit_url_snapshots`.
4. **Metric reads.** Every metric has three field names: value (`clicks`), change (`clicks_trend`, percent for counts, points or places for rates) and previous (`clicks_prev`). Filters on change are the same metric read another way.
5. **Cache.** Answers are cached under the workspace's `pages` data version (bumped by GSC and GA4 syncs and by AI visibility data landing) for at most 15 minutes, because the hourly copy bumps nothing. Workspace context (primary domain, connected sources, audit) is cached 5 minutes in Redis and 30 seconds in process.
6. **Drawer.** `/api/pages/page` reads everything in one parallel wave: pipes `page_series`, `page_queries`, `page_citations`, `page_bots`, `page_audit`, plus Postgres reads for the page text (`page_content`), whether it is pinned (`site_health_pinned_urls`), the workspace's prompt wording and the site's Site Health issues. The series is also served alone by `/api/pages/page/series` so changing grain refetches only the chart.
7. **Folders.** `pages_folders` returns the path tree for the folder filter.

## Data

- Tinybird `page_daily` (ReplacingMergeTree on `updated_at`, read with FINAL): GSC and GA4 per page per day, written only by `page_daily_copy`.
- Tinybird inputs: `gsc_page_daily`, `ga_breakdowns_daily` (`dimension = 'page'` rows), `ai_traffic_page_daily`, `events_citations`, `audit_url_snapshots`, `slice_commits`.
- Endpoints: `pages`, `pages_folders`, `page_series`, `page_queries`, `page_citations`, `page_bots`, `page_audit`.
- Postgres: `page_content` (page text and embedding), `site_health_pinned_urls`, `site_health_sites`, `site_health_crawls`, `site_health_issues`.
- Upstash: `dv:{workspace}:pages` and the view cache.

## Background jobs

- `page_daily_copy`: Tinybird copy pipe, schedule `7 * * * *` (not Inngest).
Paid features fill `page_content` and run one-page audits from the drawer.

## External services / models

None directly; it reads what GSC, GA4, AI traffic, AI visibility and Site Health collected.

## Things to check

- Tinybird: `tb --cloud sql "SELECT max(updated_at), max(date) FROM page_daily WHERE workspace_id = '<id>'"`. `updated_at` should be within the last hour or two after a sync.
- A workspace with GSC but an empty table usually means its primary domain does not match the GSC host (see the host join).
- Page text coverage:

```sql
select workspace_id, count(*) from page_content group by 1 order by 2 desc limit 10;
```

## Gotchas and decisions

- `page_daily` is a scheduled copy, not a materialized view, because the GSC and GA4 sources use versioned commits; a live MV would count uncommitted and superseded rows.
- The copy is driven by `slice_commits` rows, not by scanning `ingested_at`, which keeps the hourly run cheap.
- GA4 users summed over days double-counts returning users, so it can read slightly above GA4's own range figure.
- Audit data comes from Site Health.

## Key files

- `src/lib/pages/server.ts`, `src/lib/pages/fields.ts`, `src/lib/pages/detail-server.ts`
- `src/app/api/pages/route.ts`, `src/app/api/pages/page/route.ts`
- `tinybird/copies/page_daily_copy.pipe`, `tinybird/datasources/page_daily.datasource`, `tinybird/endpoints/pages.pipe`
- `src/components/pages/PagesView.tsx`, `src/components/pages/PageDrawer.tsx`
