# AI Traffic

Shows the AI side of a website's real traffic: which AI crawlers and assistants fetch which pages (GPTBot, ClaudeBot, PerplexityBot and others), whether each bot is really who it claims to be, and how many human visitors click through from AI answers (ChatGPT, Perplexity, Gemini and others). Data comes from a small tracker the customer installs at their edge or CMS, which posts visits to Orchly.

## Where it lives

- UI: `/[workspaceSlug]/ai-traffic` and `/[workspaceSlug]/ai-traffic/[tab]`, tabs `analytics`, `pages`, `audit-logs`, `settings`. Components in `src/components/ai-traffic/` (`AITrafficMonitor.tsx`, `PagesTab.tsx`, `AuditLogsTab.tsx`, `AITrafficSettings.tsx`, `PlatformConfigDrawer.tsx`).
- Ingest: `/api/ai-traffic/track` (public, authenticated by integration key or plugin signature).
- Reads: `/api/ai-traffic/overview`, `/api/ai-traffic/pages`, `/api/ai-traffic/audit-logs`, `/api/ai-traffic/audit-logs/export`, `/api/ai-traffic/settings/health`, `/api/ai-traffic/integrations/status`.
- Setup: `/api/ai-traffic/integrations/cloudflare` (deploys a Worker), `/api/ai-traffic/integrations/cloudflare/zones`, `/api/ai-traffic/integrations/vercel` (sets the key on the project and returns middleware for the customer to commit; never deploys), `/api/ai-traffic/workspace-domain`. Framer and Webflow sites go through GA4; their `framer` and `webflow` routes only disconnect connections made before that.
- Library: `src/lib/ai-traffic/` (`patterns.ts` bot and referrer patterns, `verify-bot.ts`, `ingest.ts`, `freshness.ts`, `connection-methods.ts`, `overview.ts`, `pages.ts`, `audit-log.ts`).
- Entitlement: feature key `ai_traffic` in `src/lib/entitlements/features.ts` (minimum tier `pro`).

## How it works

1. **Install.** Methods are catalogued in `src/lib/ai-traffic/connection-methods.ts`: Cloudflare Worker, Vercel middleware, WordPress plugin, and for hosted builders (Framer, Webflow, Squarespace, Wix, Ghost) the GA4 referral path instead of edge tracking. Each tracker is a `connections` row with `provider_category = 'plugin'`; its API key is stored hashed.
2. **Authenticate.** `/api/ai-traffic/track` accepts one event or a batch (up to 1,000). The WordPress plugin signs requests (`x-orchly-signature`, verified against the raw body); everyone else sends `X-API-Key`, matched by hash (`findSecretByApiKey`, with a legacy fallback on a hash in the connection config). A WordPress key sent in the clear is refused.
3. **Filter.** Per event:
   - rate limits (60 per IP per minute, 500 per hour, 100,000 visits per workspace per day);
   - bot detection by user agent (`AI_BOT_PATTERNS`, which also keeps Googlebot and Bingbot as Search Indexing); other bots (social crawlers, HTTP clients, monitors, headless browsers) are dropped;
   - humans are kept only if the referrer or `utm_source` points at an AI platform (`AI_REFERRER_PATTERNS`); repeat hits from the same IP and AI referrer within 3 seconds are reclassified as `<Platform> Prefetch` bot visits;
   - same IP plus page within 30 seconds is silently dropped.
4. **Verify the bot.** `verifyBot` (`src/lib/ai-traffic/verify-bot.ts`) checks the IP against the vendor's published ranges (cached a day) and, where the vendor documents it, forward-confirmed reverse DNS. Result `verified`, `spoofed` or `unknown` in `bot_verification`. Only the IP hash is stored, so this cannot be redone later.
5. **Country.** Caller-supplied value, then the CDN header, then an IP lookup.
6. **Write once.** All accepted visits of the request are sent to Tinybird `ai_traffic_events` in one `ingestVisits` call inside `after()`, so the response is not delayed and the write is not dropped when the function freezes. The connection's status flips from pending to active on first data.
7. **Rollups.** `mv_ai_traffic_daily` feeds `ai_traffic_daily` (AggregatingMergeTree) and `mv_ai_traffic_page_daily` feeds `ai_traffic_page_daily` (SummingMergeTree).
8. **Freshness.** `src/lib/ai-traffic/freshness.ts` bumps the workspace's `traffic` data version at most once per five minutes (SET NX EX), so views stay cached on busy sites.
9. **Read.** Overview reads one pipe (`ai_traffic_overview`); other widgets read `ai_traffic_kpis`, `ai_traffic_timeseries`, `ai_traffic_platform_timeseries`, `ai_traffic_dimension`, `ai_traffic_pages`, `ai_traffic_pages_table`, `ai_traffic_audit_logs`. Every read drops `spoofed` rows.

### Categories

Bot category is computed at read time by `botCategorySql()` in `src/lib/ai-traffic/patterns.ts` from `visitor_type` and `bot_name` (not the stored `bot_type`), so history always lands in the current categories: Human Visit, AI Citation (includes prefetches), AI Agent, AI Indexing, AI Training, Search Indexing, Other. The same string is pasted into every pipe that groups by it; a test keeps them in step. `botCategory()` is its TypeScript twin, for rows read without SQL. Colours per category live in `src/lib/ai-traffic/bot-types.ts`.

## Data

- `connections` (tracker rows, `provider_category = 'plugin'`), `secrets` (key hashes).
- Tinybird `ai_traffic_events`: one row per stored visit (TTL 760 days); `bot_verification` is `''` for humans and pre-Sep-2026 rows.
- Tinybird `ai_traffic_daily`, `ai_traffic_page_daily`: daily rollups; `page_bots` endpoint feeds Page 360.
- Upstash: `dv:{workspace}:traffic` data version and the five-minute bump claim.
- The old Postgres visits table and its rollups are gone; `ingest.ts` still holds the one-off backfill helpers (delete slice, then ingest).

## Background jobs

None. Ingest is push-only from the customer's site.

## External services / models

Vendor IP range lists and DNS (bot verification), Cloudflare API (Worker deploy, zones), Vercel API (project lookup, one environment variable). No models. Country comes only from the CDN header the tracker forwards (Cloudflare, Vercel, CloudFront); a visitor's IP is never sent to a lookup service. The stored `ip_hash` is an HMAC keyed by `VISITOR_HASH_SECRET`.

## Things to check

- `GET /api/ai-traffic/track` is a health check.
- `/api/ai-traffic/settings/health` and `/api/ai-traffic/integrations/status` show whether a workspace's tracker has sent data recently.
- Tinybird (read-only): `tb --cloud sql "SELECT bot_verification, count() FROM ai_traffic_events WHERE visited_at > now() - INTERVAL 1 DAY GROUP BY 1"`. Healthy: most known-vendor bots `verified`, a meaningful `spoofed` share for GPTBot and Google-Extended is normal.
- Trackers never activated:

```sql
select provider, is_active, count(*) from connections where provider_category = 'plugin' group by 1,2;
```

## Gotchas and decisions

- Never trust a `googleusercontent.com` reverse DNS as Google: it is Google Cloud customers. Most "Google-Extended" visits and many "GPTBot" visits come from addresses the vendor does not own.
- `unknown` is never treated as fake (Anthropic and Meta publish no verification method).
- Rate limits, duplicate detection and prefetch detection are in-memory per serverless instance, so they are best-effort, not global.
- Categories are keyed on bot name because a bot's stored type can change; changing a materialized view's category logic forces a rebuild of the page rollup and a backfill rerun.
- One Tinybird call per request, not per event: a 1,000-event batch used to be 1,000 HTTP calls.

## Key files

- `src/app/api/ai-traffic/track/route.ts`
- `src/lib/ai-traffic/patterns.ts`, `src/lib/ai-traffic/verify-bot.ts`, `src/lib/ai-traffic/ingest.ts`, `src/lib/ai-traffic/freshness.ts`
- `src/lib/ai-traffic/connection-methods.ts`, `src/lib/ai-traffic/overview.ts`
- `tinybird/datasources/ai_traffic_events.datasource`, `tinybird/materializations/mv_ai_traffic_daily.pipe`
