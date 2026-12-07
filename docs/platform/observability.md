# Error tracking

Production errors go to **PostHog Error Tracking** (the same project as product analytics and LLM traces). There is no Sentry.

## Where errors come from

| Source | How | `source` property |
| --- | --- | --- |
| Browser | `capture_exceptions: true` in `src/lib/posthog.ts` (uncaught errors, unhandled rejections) and `src/app/global-error.tsx` (render errors React catches) | `global-error` or none |
| Routes, server actions, server renders | `onRequestError` in `src/instrumentation.ts` | `request` |
| Inngest functions | `src/inngest/error-middleware.ts`, only the failure that ends a run (last attempt, NonRetriableError, uncaught StepError) | `inngest` |
| Handled failures worth knowing about | `captureServerError(error, { source, ... })` from `src/lib/observability/capture-error.ts`, or `log.error` from a `createLogger` (`src/lib/log.ts`) | `billing`, `prompt-tracking`, `brightdata-budget` |

Server events carry `workspace_id` when known, plus `path`/`method`/`route` (requests) or `function_id`/`event_name`/`run_id`/`attempt` (Inngest). The person is the user id when the browser identified them, otherwise the event is personless. Messages and stacks are redacted (keys, JWTs, credentials in URLs, emails) before sending.

To report a caught error yourself, call `log.error` on a logger, or `await captureServerError(e, { source: 'my-area', workspaceId })` when there is no logger at hand. It no-ops without `NEXT_PUBLIC_POSTHOG_KEY` and never throws.

## Finding them

PostHog > Error tracking lists issues grouped by exception type and stack. Filter by `source`, `workspace_id` or `function_id`. From an issue, open a session replay or the person to see what they did before it.

## Alerts

In Error tracking, open its settings and the Alerting section (the exact menu moves between PostHog releases):

1. **Issue created**: notify Slack or email on every new issue. Best default.
2. **Issue reopened**: a resolved issue came back.
3. **Spike**: use the built-in spike trigger if your project has it, otherwise an insight on `$exception` events (trends, count, filtered by `source` if you like) with an alert, e.g. more than 50 in an hour.

## Source maps

Client stacks are minified, because the build does not upload source maps to PostHog. Server stacks are readable.

# Traces to your own collector

Set `OTEL_EXPORTER_OTLP_ENDPOINT` (or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`) and every OpenTelemetry span the app records goes to that collector: Next.js request and render spans, outgoing `fetch` calls, and the agent and model spans below. Any OTLP backend works (Grafana Tempo, Honeycomb, Jaeger, an OpenTelemetry Collector). `OTEL_EXPORTER_OTLP_HEADERS` carries an API key, `OTEL_SERVICE_NAME` names the service (default `orchly`), and the other standard OpenTelemetry variables (protocol, sampler) apply as the specification describes. Registration is in `src/instrumentation.ts`; with neither an endpoint nor a PostHog token, no tracer is registered. Settings, Install, Status shows whether it is on.

# AI and MCP analytics

Every model call and MCP tool call goes to PostHog (same project), shown under AI observability and MCP analytics.

| What | How | Events |
| --- | --- | --- |
| Agent chat, document chat, agent runs, Collection AI columns | OpenTelemetry traces, `src/lib/ai/tracing.ts` (`agentTracing` on the `streamText` call) | `$ai_trace`, `$ai_span`, `$ai_generation` |
| Every other model call (detection, perception, Site Health, Brand Brain, images, embeddings...) | `recordModelUsage` writes `usage_events`, then `src/lib/ai/usage-analytics.ts` sends one `$ai_generation` per call with the AI Gateway's exact cost | `$ai_generation` with `source: usage_events` |
| MCP server | `@posthog/mcp` `instrument()` in `src/lib/api/mcp/analytics.ts` | `$mcp_initialize`, `$mcp_tools_list`, `$mcp_tool_call`, `$exception` for failed calls |

A traced call passes `traced: true` to `recordModelUsage` so it is not sent twice. Non-model vendor calls (Bright Data, DataForSEO, Context.dev) are only in `usage_events`.

Every event carries the same keys (`src/lib/ai/analytics-context.ts`), so one breakdown works across all three: `workspace_id`, `workspace_name`, `organization_id`, `organization_name`, `feature`, `feature_label`, `feature_area` and `funding` (from `usage-features.ts`), and `triggered_by` (`person` or `background`). The person is the user id when someone is behind the call, the same id the browser identifies, so it sits on their profile with their email. Background work belongs to `workspace:<id>`, a profile named "<workspace> (workspace)". An MCP call with an API key is `api_key:<id>`.

Agent tools report failure as a result (`{ ok: false, error }`) so the model can recover. The trace records those as failed spans, so they appear in AI observability > Errors next to failed model calls.

Costs: `$ai_cache_reporting_exclusive: false` is set on every event because AI SDK input counts include cached tokens. Without it PostHog prices an Anthropic call's input in full and adds the cache reads on top.

MCP analytics needs no setup. The MCP instrumentation passes `context: false`, `captureModel: false` and `enableConversationId: false`; otherwise the SDK adds three arguments to every tool and a block to every result.

# Uptime and job monitoring

PostHog only sees errors while the app is up and sending events. To notice an outage, or a job that
silently stops, watch the install from outside with any uptime service:

| Check | Path | Healthy when |
| --- | --- | --- |
| Data layer | `/api/health` | 200: the database and the analytics store each answer one cheap query (`src/app/api/health/route.ts`) |
| Background jobs | `/api/health/jobs` | 200: no pg_cron job's last run failed, pg_cron ran in the last 2 hours, and no tracked prompt is more than 3 hours overdue (`monitoring_job_health()`) |

A status-code check is enough for both. The 503 body of `/api/health` names the store that failed.
`/api/health/jobs` answers anonymous callers with the status code alone; send
`Authorization: Bearer <HEALTH_CHECK_SECRET>` to get what failed, e.g.
`{"failing":["cron:prune-ai-prompt-executions"]}` or `prompts-overdue:12`. The same list is logged as
`jobs unhealthy` either way.

## Heartbeats

A heartbeat service expects a ping per run and alerts when one does not arrive in time. Inngest
functions ping from `src/inngest/heartbeat-middleware.ts` when a run finishes without error.
`BETTERSTACK_HEARTBEATS` chooses which: a JSON map of function id to ping URL. Any service that takes
a GET ping works (Better Stack, Healthchecks.io, Cronitor), and adding a job is an env change.

| Function id | Runs | Suggested period + grace |
| --- | --- | --- |
| `ai-visibility-enterprise-orchestrator` (prompt tracking) | every 15 min | 15 min + 30 min |
| `gsc-daily-sync` | daily 04:00 UTC | 24 h + 2 h |
| `ga4-daily-sync` | daily 05:00 UTC | 24 h + 2 h |

A heartbeat proves the run finished, not that it did useful work, which is why `/api/health/jobs`
also checks for overdue prompts.
