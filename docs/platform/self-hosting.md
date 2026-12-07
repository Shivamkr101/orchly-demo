# Self-hosting

Orchly runs on Docker, Vercel or Cloudflare Workers from the same code and the same Supabase schema.
This page picks the path; the guide for that path has the steps.

| | Docker | Vercel | Cloudflare Workers |
|---|---|---|---|
| Guide | `self-hosting-docker.md` | `deploy-buttons.md` | `deploy-buttons.md`, then `cloudflare.md` |
| Start with | `npx create-orchly` | Deploy button in the README | Deploy button in the README |
| Analytics store | ClickHouse, in the compose stack | Tinybird | Tinybird |
| Cache and rate limits | Redis, in the compose stack | Upstash | Upstash |
| Background jobs | Inngest server, in the compose stack | Inngest Cloud | Inngest Cloud |
| Plan needed | A host with Docker | Vercel Pro | Workers Paid |
| Differences | None | None | Saved results are off (`cloudflare.md`) |

Every path needs a Supabase project (Supabase Cloud or self-hosted) for Postgres, Auth and Storage.
The migrations in `supabase/migrations/` build its schema from empty and upgrade any earlier install.

## After the first deploy

1. **Sign up.** The first account becomes the install's owner. Later accounts need an invitation
   unless the owner opens signups (Settings, Team).
2. **Status.** Settings, Install, Status checks every service and lists the features with the
   variables each one still needs (`src/lib/instance/status.ts`). Until the main ones (AI and Bright
   Data) are set, the sidebar shows the owner a link to it.
3. **AI.** On Vercel, model calls go through AI Gateway with the project's own token. Elsewhere, or
   to use another provider, set `AI_GATEWAY_API_KEY`, `OPENROUTER_API_KEY`, your own OpenAI,
   Anthropic or Google keys, or an OpenAI-compatible server: `ai-providers.md`.
4. **Data.** Set `BRIGHTDATA_API_KEY` so prompts collect answers: `brightdata-setup.md`.
5. **Reading websites.** Works without setup; a Web Unlocker zone, Firecrawl or Context.dev adds
   JavaScript sites and web search: `web-data.md`.
6. **Google.** Sign in with Google, Search Console and GA4 each need an OAuth client:
   `google-setup.md`.

## Optional features

Each is off until its variables are set; `.env.example` lists them with a comment each.

| Feature | Variables |
|---|---|
| Reading JavaScript sites, web search (`web-data.md`) | `BRIGHTDATA_UNLOCKER_ZONE`, `FIRECRAWL_API_KEY` or `CONTEXT_DEV_API_KEY` |
| Storing integration credentials (CMS, API keys) | `SECRETS_ENCRYPTION_KEY` |
| Connecting any OAuth integration | `OAUTH_STATE_SECRET` |
| Bing Webmaster Tools | `BING_WEBMASTER_CLIENT_ID`, `BING_WEBMASTER_CLIENT_SECRET` |
| Invitation and notification emails | `RESEND_API_KEY` |
| Keyword and SERP data | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` |
| PageSpeed checks in Site Health | `PAGESPEED_INSIGHTS_API_KEY` |
| Bot protection on credit-spending actions | `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` |
| Agents in Slack | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` |
| Product analytics and errors | `NEXT_PUBLIC_POSTHOG_KEY` (`observability.md`) |
| Traces to your own collector | `OTEL_EXPORTER_OTLP_ENDPOINT` (`observability.md`) |

## Upgrades and data

- Releases can be skipped; migrations expand first and drop old shapes a release later
  (`CONTRIBUTING.md`, Database). Each guide has its upgrade steps.
- Backups: the database per Supabase's own docs, `self-hosting-docker.md` for the compose
  volumes.
- The install sends one ping a day with its domain and usage counts, never customer data; `telemetry.md` lists every field and how to turn it off.
