# AI Visibility

Tracks how a brand shows up in AI answers. Customers add prompts (grouped into topics), pick engines, and every day Orchly asks each engine each prompt, detects which brands the answer names, stores the answer, its citations and its web-search fan-out queries, and shows visibility, share of voice, rank, sources and competitor comparisons.

## Where it lives

- UI: `/[workspaceSlug]/ai-visibility` and `/[workspaceSlug]/ai-visibility/[tab]`. Tabs (`src/components/ai-visibility/tab-loaders.ts`): overview, prompts, citations, competitors, perception, query-fanouts, settings. The section layout reads the tab from the URL.
- API: `src/app/api/ai-visibility/` (prompts, topics, tags, brands, competitors, citations, fan-outs, responses, analytics, brand rankings). Manual runs: `/api/ai-visibility/prompts/run` (one prompt, or all when no id is given); progress: `/api/ai-visibility/execution-status`.
- Libraries: `src/lib/ai-visibility/` (tracking service, detection, storage, read routes), `src/lib/brand-identity/` (canonical brand ids), `src/lib/tinybird/publish.ts` (event ingest), `src/lib/blob-store/` (answer bodies).
- Jobs: `src/inngest/ai-visibility/`, `src/inngest/brand-mention-processor.ts`.

## How it works

1. **Configure.** Prompts live in `ai_prompts` under `ai_topics`. `target_models` is the prompt's chosen engines; `frequency` (`hourly`, `daily`, `weekly`) sets the cadence. Own brand comes from `brand_profiles`, competitors from `ai_competitors`.
2. **Claim.** `ai-visibility-enterprise-orchestrator` runs every 15 minutes (singleton). It first clears locks older than 10 minutes (`find_stale_ai_prompt_locks`, `clear_stale_ai_prompt_locks`), then calls `claim_due_ai_prompts` in pages of 100 (max 20 pages). The RPC stamps `processing_at`/`processing_by` with `FOR UPDATE SKIP LOCKED` and only returns enabled prompts in enabled topics, not `auto_paused`, whose workspace has `tracking_mode = 'live'`.
3. **Entitle and dedupe.** Per workspace, `get_allowed_ai_models_for_workspace` narrows `target_models` to what the plan and add-ons allow. One query reads today's `ai_prompt_executions` for the batch: a prompt-engine with a `completed` row today is skipped; one with 4 counted attempts today (`MAX_ATTEMPTS_PER_DAY`) is skipped. Auth failures (401, `failure_category = 'authorization'`) do not count toward the ceiling.
4. **Dispatch.** One `ai-visibility/execute-single-v2` event per prompt-engine, event id `prompt-{id}-{model}-{day}-a{attempts}` so repeated ticks collapse. Then `release_ai_prompt_locks(..., true)` releases every claimed prompt and advances `next_run_at`.
5. **Execute.** `ai-visibility-single-executor-v2` (concurrency 5 global, 2 per workspace, 3 retries). Step `start-scrape` holds the duplicate guard (a row for this prompt-engine today means stop) and the scrape gate:
   - Bright Data daily record budget (`src/lib/brightdata/daily-budget.ts`, skipped for Claude);
   - per-engine circuit breaker (`src/lib/ai-visibility/engine-circuit.ts`).
   A refusal writes a `failed` row with `failure_category` `budget_exhausted` or `circuit_open`.
6. **Scrape.** `BrightdataService` (`src/lib/ai-visibility/scraping-service/brightdata.ts`) buys the answer. ChatGPT, Gemini, Perplexity and Google AI Mode use Bright Data datasets; Google AI Overview uses the Bright Data Google Search dataset (`performBrightDataGoogleSearch`, which parses the AI Overview out of the SERP); Claude is answered through the AI Gateway (`anthropic/claude-haiku-5.5` with web search), not Bright Data, so its answers come from the API rather than the claude.ai app.
7. **Wait without holding a slot.** With `BRIGHTDATA_WEBHOOK_SECRET` set (production), ChatGPT, Gemini, Perplexity and Google AI Mode start as an async `/trigger` job with `endpoint=https://<app>/api/webhooks/brightdata/snapshot` and `auth_header=Bearer <secret>`. Bright Data POSTs the finished records there (snapshot id in the `dca-collection-id` header, retried on failure); the route checks the secret and sends `brightdata/snapshot.ready` (event id `bd-snapshot-<id>`, so retries collapse). The executor waits on it with one `step.waitForEvent` (20 min), then looks: up to 3 looks (0, 30, 60 s) after a delivery, one last look after a timeout. Without the secret (local, preview) the executor polls instead: `step.sleep` then one `collect-snapshot-N` step per look (`snapshotPollDelays`: 20, 20, 30, 30, 45 s, then every 60 s, up to 20 minutes). Either way a waiting run holds no concurrency slot. Timeout stores a failed row and returns (no retry). Code: `src/lib/brightdata/snapshot-webhook.ts`, `triggerSinglePrompt` in `brightdata.ts`.
8. **Analyze.** `VisibilityTrackingService.analyzeAndStoreResponse` (`src/lib/ai-visibility/index.ts`):
   - `detectGrounded`: known brands matched deterministically by alias; one structured LLM call (`EXTRACTION_MODEL`) finds other brands, mention type and a sentiment label; every LLM claim needs a verbatim evidence quote or it is dropped.
   - `getBrandResolver` maps each name to a canonical `brand_id` (exact alias, fuzzy name, else a new `discovered` brand).
   - Postgres row in `ai_prompt_executions` (with `response_preview`, first 1,500 chars); the full body goes to Storage as `response_text` (plain, used for detection) plus `markdown_response` when the engine sends markdown (the answer drawer renders it; answers without it show plain text).
   - `publishExecutionToTinybird` appends to `events_executions`, `events_mentions`, `events_citations` (with `classifyCitation` content and source type) and `events_fanouts`. Fire-and-forget.
   - Shopping workspaces also extract products (see `docs/features/shopping-visibility.md`).
9. **Release and refresh.** `release_ai_prompt_lock` clears the lock (success moves `next_run_at`). After a publish, `ai-visibility/data-landed` is sent; `ai-visibility-data-version` debounces it per workspace (2 min, max 10) and bumps the `visibility`, `pages` and `shopping` data versions.
10. **Read.** Routes are defined with `route()`, which resolves the workspace from the Redis context; `route-kit.ts` holds the shared brand and window helpers, `withViewCache` caches the payload for 6 h keyed by the data version, pipes read Tinybird rollups.
11. **Citation pages.** `brand-mention-processor` (daily 02:15 UTC) fans out `brand-mentions/workspace.scan` per live workspace; `CitationPageScanner` scrapes each cited URL once globally (`citation_pages`, markdown in Storage, 90-day freshness, 7 days for failures) and string-matches the workspace's brands into Tinybird `events_citation_mentions`.

### Prompt tags, branding and intent

- Tags: `prompt_tags` plus `ai_prompts.tag_ids`. Branding: `ai_prompts.branding` (`branded`/`non_branded`), set in SQL by `relabel_prompt_branding` via `prompt_names_own_brand`; triggers on `workspace_brands` and `workspace_brand_aliases` relabel when the own brand changes. Intent: `ai_prompts.intent` (`informational`, `commercial`, `transactional`) labelled by an LLM in `src/lib/ai-visibility/prompt-intent.ts`.
- `*_source` columns (`branding_source`, `intent_source`) are `auto` or manual; automation never overwrites a manual label.
- Routes resolve these filters, plus `prompt_id` (one prompt's drawer), to prompt ids in `src/lib/ai-visibility/prompt-tags.ts`. The prompt drawer reuses the Citations tab payload and table with scope `prompt_id=<id>`.
- Filters never touch Tinybird data: `src/lib/ai-visibility/prompt-tags.ts` resolves them to a `prompt_ids` list sent as a pipe param (any-match within a filter, all-match across). No match sends `NO_PROMPTS_ID`. Filtered reads use the `scoped_*_daily` pipes.

### Brands and competitors identity

- `workspace_brands` (`kind`: `own`, `competitor`, `discovered`) and `workspace_brand_aliases` are the identity. Tinybird keys on `brand_id`; own vs competitor lives only in Postgres, so reclassifying never rewrites analytics.
- Triggers keep them in sync: `sync_brand_profile` on `brand_profiles` and `sync_competitor` on `ai_competitors` call `upsert_workspace_brand` / `demote_competitor_brand`.
- The resolver loads the map once per instance via `brand_resolver_snapshot`.

## Data

- `ai_topics`, `ai_prompts`: config, schedule and lock columns (`next_run_at`, `processing_at`, `processing_by`, `last_run_at`).
- `ai_prompt_executions`: one row per attempt (completed or failed, `failure_category`). Retention 180 days (`prune-ai-prompt-executions`).
- `ai_prompt_execution_dlq`: runs that failed after all retries (written by `onFailure`); pruned by `prune-ai-prompt-execution-dlq`.
- `workspace_brands`, `workspace_brand_aliases`, `ai_competitors`, `brand_profiles`, `prompt_tags`.
- `citation_pages`, `citation_page_links`: global store of scraped cited pages.
- Storage bucket `ai-responses` (`AI_RESPONSES_BUCKET`): `{workspace_id}/{execution_id}.json.gz` answer bodies, `citation-pages/{sha256}.md.gz` page markdown.
- Tinybird raw: `events_executions`, `events_mentions`, `events_citations`, `events_fanouts` (TTL 760 days); `events_citation_mentions` (ReplacingMergeTree, no TTL, one row per workspace, page and brand). Rollups via `mv_*_daily` into `rollup_executions_daily`, `rollup_mentions_daily`, `rollup_citations_daily`, `rollup_fanouts_daily`.
- Main endpoints: `visibility_overview`, `brand_rankings`, `citations_overview`, `fanouts_overview`, `recent_mentions_feed`, `prompt_metrics`, `execution_details`.
- Upstash: `circuit:v1:{engine}:failures|open|probe`, `bd:records:{YYYY-MM-DD}`, `dv:{workspace}:visibility`, view cache `vc1:*`.

## Background jobs

| Inngest id | Trigger | Concurrency |
|---|---|---|
| `ai-visibility-enterprise-orchestrator` | cron `*/15 * * * *` | 1 |
| `ai-visibility-single-executor-v2` | `ai-visibility/execute-single-v2` | 5 global, 2 per workspace |
| `ai-visibility-data-version` | `ai-visibility/data-landed` | debounce 2m per workspace |
| `prompt-intent-on-add` / `prompt-intent-sweep` | `ai-visibility/prompts.added` / cron `17 * * * *` | debounce 10s |
| `brand-mention-processor` / `brand-mention-workspace-scan` | cron `15 2 * * *` / `brand-mentions/workspace.scan` | 1 / 1 |

## External services / models

Bright Data (engine datasets and the Google Search dataset, `BRIGHTDATA_API_KEY`; snapshot webhooks `BRIGHTDATA_WEBHOOK_SECRET`), Vercel AI Gateway (Claude answers; `EXTRACTION_MODEL` for detection and intent), Bright Data markdown scrape for citation pages.

## Things to check

```sql
-- Live prompts overdue by more than an hour (a few is normal; hundreds means the scheduler froze)
select count(*) from ai_prompts p join workspaces w on w.id = p.workspace_id
where w.tracking_mode = 'live' and p.enabled and p.next_run_at < now() - interval '1 hour';
-- Stuck locks (healthy: 0)
select count(*) from ai_prompts where processing_at < now() - interval '10 minutes';
-- Today's results by engine and failure reason
select model, status, failure_category, count(*) from ai_prompt_executions
where executed_at >= current_date group by 1,2,3 order by 4 desc;
```

Paused workspaces keep `next_run_at` in the past by design, so always join `workspaces.tracking_mode`. Many `circuit_open` rows for one engine means the breaker tripped; check that engine in Bright Data.

## Gotchas and decisions

- **Every exit must release the lock.** An exit that skips the release leaves the prompt locked and unrun. Release failures throw so Inngest retries them.
- **Attempted is not succeeded.** A "ran today" check that counted failures would let one expired Bright Data token blank a whole day. Only `completed` rows skip; auth failures do not count toward the 4-attempt ceiling.
- **Duplicate guard lives inside the buying step**, because Inngest replays the handler from the top on every step.
- **Circuit breaker** opens after 8 consecutive failures within an hour, skips for 30 minutes, then lets one probe through. "No AI Overview available", budget and circuit skips do not count. Fail-open if Redis is down; so is the budget (default 10,000 records a day, `BRIGHTDATA_DAILY_RECORD_BUDGET`).
- Entitlement is checked at dispatch, not stored: `target_models` is a preference, so a downgrade takes effect on the next tick.
- **Webhook, not polling, for snapshots.** Each poll was a `step.sleep` plus a `step.run`, and Inngest bills both: polling cost ~10 executions per run (up to ~44 for a slow Perplexity answer), enough to dominate an account's Inngest usage. The webhook path is ~5. Bright Data documents a completion webhook only for `/trigger` (`endpoint` + `auth_header`), not for `/scrape`, so webhook runs get no synchronous answer. A lost or early delivery only delays the result to the 20-minute final look. Inputs for `/scrape` and `/trigger` come from one builder (`buildDatasetInput`).
- The executor collects Bright Data snapshots itself (`checkSnapshotOnce`); there is no background snapshot poller.
- Postgres `ai_citations` and `ai_detected_brands` are retired and the fan-out query table is dropped; Tinybird is the only analytics store.
- Brand mentions in citation pages come only from the daily scan (`brand-mention-processor`).
- Perplexity has run at very high failure rates (snapshot timeouts); expect it to be the engine most often behind an open circuit.
- The old Sentiment widget is retired; see `docs/features/perception.md`.

## Key files

- `src/inngest/ai-visibility/orchestrator.ts`, `src/inngest/ai-visibility/executor.ts`, `src/inngest/ai-visibility/tracking-config.ts`
- `src/lib/ai-visibility/index.ts`, `src/lib/ai-visibility/scraping-service/brightdata.ts`
- `src/lib/ai-visibility/analysis-service/grounded-detector.ts`, `src/lib/ai-visibility/analysis-service/citation-classifier.ts`
- `src/lib/ai-visibility/execution-store.ts`, `src/lib/blob-store/index.ts`
- `src/lib/ai-visibility/engine-circuit.ts`, `src/lib/ai-visibility/snapshot-schedule.ts`, `src/lib/brightdata/daily-budget.ts`
- `src/lib/brightdata/snapshot-webhook.ts`, `src/app/api/webhooks/brightdata/snapshot/route.ts`
- `src/lib/brand-identity/resolver.ts`, `src/lib/tinybird/publish.ts`
- `src/lib/ai-visibility/route-kit.ts`, `src/lib/ai-visibility/prompt-tags.ts`, `src/lib/ai-visibility/data-version.ts`
