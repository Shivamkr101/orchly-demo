# Background Jobs

Anything slow, scheduled or retried runs off the request path. Two mechanisms exist: **Inngest** (everything: tracking, syncs, crawls, emails, content) and **pg_cron** (database housekeeping, see `docs/platform/database.md`). Tinybird copy pipes (`page_daily_copy`) are scheduled inside Tinybird.

## Where it lives

- Inngest client: `src/inngest/client.ts` (app id `orchly-workflow-platform`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`; dev keys only outside production), exponential backoff with jitter capped at 30 s.
- Error reporting: `src/inngest/error-middleware.ts` sends only run-ending failures (last attempt, `NonRetriableError`, an uncaught exhausted step) to PostHog Error Tracking via `captureServerError`.
- Registry: `src/inngest/functions.ts` (`allFunctions`), served at `/api/inngest` (`maxDuration` 800 s in `vercel.json`).
- Paid features register more functions through the same registry.

## The 5-slot rule

The Inngest plan allows **5 concurrently executing steps account-wide**. Every function shares them.

- A function may not declare a concurrency limit above 5, or Inngest rejects the whole app sync.
- Heavy producers take a global limit plus a per-key limit (usually `event.data.workspaceId`) so one big workspace cannot hold every slot.
- Sweeps with all night to finish run at concurrency 1.
- Only executing steps count. A run in `step.sleep` or `step.waitForEvent` holds nothing, so long waits must be sleeps, not inline polling.

## Patterns

- **Scheduler plus worker (fan-out).** A cron function finds the work (live workspaces only, via `filterTrackableWorkspaces` or `tracking_mode = 'live'`) and sends one event per unit with `step.sendEvent`, in chunks (100 to 500 per call). Event ids carry the day or week (`brand-mentions-{ws}-{day}`, `perception-run-{ws}-{week}`) so a retried cron cannot queue twice.
- **Claim before work.** Producers must not depend on consumers finishing to avoid re-enqueueing: claim in the same statement that hands work out (`claim_due_ai_prompts`, `content_pages_claim_titles`), release every claim explicitly. The Rank Tracker was paused because it broke this rule.
- **Wait for the vendor's webhook, not a poll.** Every `step.sleep` and every `step.run` is a billed execution, so a sleep-poll loop multiplies cost by the number of looks. Prefer a vendor webhook that sends an event, awaited with one `step.waitForEvent` plus a final look on timeout (Bright Data snapshots: `src/lib/brightdata/snapshot-webhook.ts`). Sleep-poll (`step.sleep` then one short `step.run` per look, `src/lib/ai-visibility/snapshot-schedule.ts`) is the fallback when no webhook exists.
- **Billing unit.** Inngest bills executions: each run start and each step (including sleeps and waits). Hobby is capped at 50,000 a month and pauses new runs at the cap.
- **Guard inside the buying step.** A duplicate check for paid work goes inside the step that pays, because Inngest replays the handler from the top on every step.
- **Keep step output small.** Step returns go through JSON into run state (a few MB). Park big payloads in Storage or Postgres.
- **Every run ends somewhere.** Use `onFailure` to mark the row failed (DLQ for prompts), plus a reaper for runs killed outright.

## Inngest functions by area

| Area | Function ids | Triggers | Concurrency |
|---|---|---|---|
| AI visibility | `ai-visibility-enterprise-orchestrator`, `ai-visibility-single-executor-v2`, `ai-visibility-data-version` | cron `*/15 * * * *`; `ai-visibility/execute-single-v2`; `ai-visibility/data-landed` (debounced) | 1; 5 + 2 per workspace |
| AI visibility | `prompt-intent-on-add`, `prompt-intent-sweep` | `ai-visibility/prompts.added`; cron `17 * * * *` | debounced |
| Citations | `brand-mention-processor`, `brand-mention-workspace-scan` | cron `15 2 * * *`; `brand-mentions/workspace.scan` | 1; 1 |
| Perception | `perception-schedule`, `perception-setup`, `perception-run`, `perception-answer` | cron `TZ=UTC 20 * * * *`; `perception/setup`; `perception/run`; `perception/answer` | 1; 3; 3; 5 + 2 per workspace |
| Shopping | `shopping-catalog-import`, `shopping-catalog-sync` | `shopping/catalog.import`; `shopping/catalog.sync` | 5 + 1 per workspace |
| GSC | `gsc-daily-sync`, `gsc-backfill`, `gsc-site-sync` | cron `0 4 * * *`; `gsc/backfill.requested`; `gsc/site.sync` | worker 5, throttle 120/min |
| GSC indexing | `gsc-indexing-scheduler`, `gsc-indexing-sync` | cron `0 5 * * *`; `gsc/indexing.sync` | 3 |
| GA4 | `ga4-daily-sync`, `ga4-backfill`, `ga4-property-sync` | cron `0 5 * * *`; `ga/backfill.requested`; `ga/property.sync` | worker 4, throttle 60/min |
| Bing | `bing-daily-sync`, `bing-site-sync` | cron `0 6 * * *` or `bing/sync.requested`; `bing/site.sync` | 1; 1 |
| Site inventory | `sitemap-sync-scheduler`, `sitemap-sync-run` | cron `0 2 * * *`; `sitemap/sync.requested` | 10 + 1 per sitemap |
| Brand Brain | `brain-setup`, `brain-file-added`, `brain-website-read`, `brain-website-cron`, `brain-embed-sweep` | `brain/setup`; `brain/file.added`; `brain/website.read`; cron `0 5 1 * *`; cron `30 3 * * *` | 1 per workspace, 5 |
| Email | `weekly-snapshot-emailer`, `snapshot-email-send` | cron `0 9 * * 1`; `snapshot-email/send` | 1; 1 |
| Usage | `api-usage-flush` | cron `TZ=UTC 15 0 * * *` | 1 |

Crons without `TZ=` run in UTC as well. Feature docs describe each flow. Paid features add their own functions to the same registry.

## Things to check

- Inngest dashboard: failed runs by function, and the account concurrency graph (sustained 5/5 with a growing backlog means a producer is outrunning its consumer).
- PostHog Error Tracking: one issue per run-ending failure.
- Queue health in Postgres: overdue live prompts (`docs/features/ai-visibility.md`), perception answers stuck `pending`.

## Gotchas and decisions

- Nothing else raises concurrency: before upgrading the plan, every `limit: 5` and per-key limit must be re-derived together.
- `retries` on a function that buys something must be paired with an idempotent purchase guard.
- Event ids are the cheapest dedupe; Inngest collapses same-id events within its window.
- Crons that mostly find no work still cost a run each; merge frequent crons where the work allows.
- `functions.ts` comments drift from code (for example GSC backfill length); trust the `createFunction` config.

## Key files

- `src/inngest/client.ts`, `src/inngest/error-middleware.ts`, `src/inngest/functions.ts`, `src/app/api/inngest/route.ts`
