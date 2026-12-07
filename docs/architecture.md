# Orchly architecture

Orchly tracks how brands appear in AI answers (ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Google AI Overviews) and in classic search, and runs AI agents that act on what it finds (write and refresh content, fix pages, reach out for links). This page is the map; each area has its own doc under `docs/features/` and `docs/platform/`.

## The pieces

| Piece | What runs there | Region / plan |
|---|---|---|
| **Next.js 16 app** (App Router) on Vercel | UI, ~260 API routes under `src/app/api`, Inngest endpoint `/api/inngest`, cron endpoints | Vercel default region (iad1) |
| **Supabase Postgres** (project `<project-ref>`) | Tenancy (orgs, workspaces, members), config, prompts, runs, records, documents, credits, encrypted credentials | us-west-1, Postgres 17, Pro plan, micro compute |
| **Supabase Auth, Storage, Realtime** | Login (email + Google), file buckets, live comments and board rows | same project |
| **Tinybird** (Forward workspace) | Analytics store: AI visibility events, GSC/GA4/Bing facts, AI traffic, site health snapshots, Page 360 | us-east-1 |
| **Inngest** | ~60 registered background functions: prompt tracking, syncs, crawls, content ideas, perception, emails | 5 concurrent steps account-wide |
| **Upstash Redis** | Caches (workspace context, analytics), rate and spend limits, circuit breakers, Bright Data budget, idempotency | |
| **PostHog** | Product analytics, LLM traces (OpenTelemetry), error tracking | cloud |

External services: Vercel AI Gateway (all model calls; default `anthropic/claude-sonnet-5`), Bright Data (AI engine answers, SERP, Reddit), DataForSEO (keyword data), Context.dev (web data), Ahrefs (domain rating), Google APIs (GSC, GA4, URL Inspection), Bing Webmaster, Resend (email), Polar (billing), Featurebase (feedback), Snov (contacts).

## How a request flows

```mermaid
flowchart LR
  B[Browser] -->|session cookie| N[Next.js route]
  N -->|verify JWT locally, resolve workspace| C{workspace in JWT claims?}
  C -->|yes| D[skip membership query]
  C -->|no| M[(Postgres membership)]
  N -->|config, records| P[(Postgres)]
  N -->|dashboard numbers| T[(Tinybird pipes)]
  N -->|cache hit| R[(Upstash)]
  N -->|events| I[Inngest] --> P & T
```

1. Every API route authenticates itself (there is no global middleware). `src/lib/supabase/api-auth.ts` verifies the JWT locally; `src/lib/workspace-context.ts` and the resolvers check membership, using the `workspace_ids` claim from the custom access token hook when present.
2. Postgres holds what the product edits; Tinybird holds what the product counts. Dashboards read Tinybird endpoints with a `workspace_id` taken from the resolved session, never from the request body.
3. Anything slow or scheduled goes to Inngest (or a Vercel Workflow for agent runs); routes return fast.

## Data ownership

| Kind of data | Lives in | Written by |
|---|---|---|
| Orgs, workspaces, members, roles | Postgres | app, auth triggers |
| Prompts, topics, brands, competitors | Postgres | app |
| AI answers, mentions, citations, fan-outs | Tinybird events (raw answer text in Storage `ai-responses`) | prompt executor (Inngest) |
| GSC / GA4 / Bing metrics | Tinybird (versioned by `slice_commits`) | sync jobs |
| AI crawler visits | Tinybird `ai_traffic_events` + rollups | `/api/ai-traffic/track` |
| Site Health crawls and issues | Postgres (`audit_*`) + Tinybird snapshots | crawl jobs, crawl worker |
| Boards, grids, documents | Postgres (`grids`, `records`, `documents`) | app, agents |
| Agent runs, messages, approvals | Postgres (`agent_threads`, `agent_messages`, `agent_tool_calls`) | chat and run engines |
| Credits and usage | Postgres (`credit_ledger`, `credit_grants`, `credit_holds`, `usage_events`) | RPCs, metering |
| Integration credentials | Postgres (`connections`, `secrets`), encrypted | OAuth callback, integration routes |

## Rules that hold everywhere

- **Tenancy:** every query is scoped to a workspace the caller belongs to. RLS on every table; service-role code must call a resolver first (enforced by `src/lib/__tests__/route-auth.test.ts`). Tinybird calls must carry a real `workspace_id` (`src/lib/tinybird/tenancy.ts`).
- **Credentials** are sealed with `src/lib/crypto/secret-box.ts` before they reach Postgres; browsers cannot read those columns.
- **Outbound fetches** of customer-supplied URLs go through `src/lib/security/safe-fetch/`.
- **Agents** never run destructive tools in background runs; everything else runs within per-run caps. Review stops only at the person's review points and before publishing.
- **Schema changes** only through `supabase/migrations` and `supabase db push`. **Tinybird changes** through `tinybird/` and `tb --cloud deploy`.

## Where to go next

- Product areas: `docs/features/`
- Platform: `docs/platform/` (authentication, security, database, Tinybird, background jobs, integrations, deployment and CI, testing, UI conventions)
- Operations: `docs/platform/secrets.md`, `docs/platform/observability.md`
