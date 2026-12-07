# Orchly docs

Short, current docs for people and agents working on Orchly. Start with `docs/architecture.md`, then open the feature or platform doc for the area you are touching. Each doc covers what the area does, how it is built, its tables and jobs, and what to check when it misbehaves.

## Start here
- [architecture.md](architecture.md): the pieces, how a request flows, where data lives, rules that hold everywhere.
- [development.md](development.md): repo map, local setup, environment, scripts and CI gates.

## Features (`docs/features/`)

| Doc | Area |
|---|---|
| [ai-visibility.md](features/ai-visibility.md) | Prompt tracking across AI engines: mentions, citations, share of voice |
| [shopping-visibility.md](features/shopping-visibility.md) | Products AI names and shows in shopping carousels, catalog import |
| [perception.md](features/perception.md) | How AI describes the brand: reputation, objections, fact check |
| [prompt-discovery.md](features/prompt-discovery.md) | Suggesting prompts from real questions |
| [organic-traffic.md](features/organic-traffic.md) | Search Console, GA4 and Bing analytics |
| [ai-traffic.md](features/ai-traffic.md) | AI crawler and assistant visits, bot verification |
| [page-360.md](features/page-360.md) | One table of every page with all its data |
| [brand-brain.md](features/brand-brain.md) | What agents know about the business |
| [reporting-and-shared-reports.md](features/reporting-and-shared-reports.md) | Shared report links and snapshot emails |
| [onboarding.md](features/onboarding.md) | Signup to first tracked brand |
| [public-api-and-mcp.md](features/public-api-and-mcp.md) | REST API and MCP server |
| [wordpress-plugin.md](features/wordpress-plugin.md) | The WordPress plugin |

## Platform (`docs/platform/`)

| Doc | Area |
|---|---|
| [authentication.md](platform/authentication.md) | Sign-in, sessions, workspace resolution, API keys |
| [security.md](platform/security.md) | Tenancy, credentials, abuse limits, agent safety |
| [database.md](platform/database.md) | Postgres schema map, RLS, migrations, retention |
| [analytics.md](platform/analytics.md) | The analytics adapter: Tinybird or ClickHouse |
| [tinybird.md](platform/tinybird.md) | Analytics store: datasources, pipes, versioned slices |
| [background-jobs.md](platform/background-jobs.md) | Inngest functions and patterns, pg_cron |
| [telemetry.md](platform/telemetry.md) | The daily install ping from self-hosted installs: what is sent, how to turn it off |
| [integrations.md](platform/integrations.md) | Customer connections: Google, Bing, CMSs, traffic sources |
| [deployment-and-ci.md](platform/deployment-and-ci.md) | What deploys where, CI gates |
| [self-hosting.md](platform/self-hosting.md) | Start here to self-host: the three paths compared, the steps after the first deploy, optional features |
| [self-hosting-docker.md](platform/self-hosting-docker.md) | Docker install: image, compose stack, variables, upgrades |
| [deploy-buttons.md](platform/deploy-buttons.md) | The Vercel and Cloudflare Deploy buttons: what to create first, what they set, the steps after |
| [cloudflare.md](platform/cloudflare.md) | Running on Cloudflare Workers: build, bindings, size, what does not work yet |
| [google-setup.md](platform/google-setup.md) | The Google OAuth client for sign-in, Search Console and GA4 |
| [brightdata-setup.md](platform/brightdata-setup.md) | The Bright Data account behind AI answers: key, scrapers, budget, webhook |
| [testing.md](platform/testing.md) | Unit tests and the static guards |
| [ui-conventions.md](platform/ui-conventions.md) | Design system and shared components |

Runbooks and reference: [secrets.md](platform/secrets.md) (credential encryption), [tinybird-tokens.md](platform/tinybird-tokens.md), [observability.md](platform/observability.md) (errors, traces, health checks, heartbeats), [security-advisories.md](platform/security-advisories.md) (npm audit decisions).

## Keeping docs accurate
- Update the doc in the same change as the code. Keep docs short: what it is, how it works, tables, jobs, things to check.
- Run `npm run docs:check` (`scripts/docs/check-docs.ts`). It checks every backticked path, API route, table, column, function, Tinybird file, Inngest id and env var against the code, and lists the ones that no longer exist.
- These docs are published with the public repository, so they name only public code; the checker reads them against the public tree.
- No markdown here is loaded at runtime. Code comments point at these docs by path, so rename with care.
- Plans and one-off audits do not live here. When a design ships, fold what still matters into the feature doc.
