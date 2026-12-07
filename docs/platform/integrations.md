# Integrations

How Orchly connects to customers' accounts: Google Search Console, GA4, Bing Webmaster Tools, Slack, CMSs (WordPress, Webflow, Ghost, Sanity, Framer), AI-traffic sources (Cloudflare, Vercel). Every connection is a row in `connections`, one per provider per workspace for most providers. OAuth providers go through two app routes (`/api/integrations/oauth/start` and `/callback`, the latter called from the app's `/oauth-callback` page) with a signed, expiring `state`; API-key providers are saved through a Next.js route. Tokens and keys are sealed before they are stored. Paid features use the same connections for agent Apps and publishing.

## Where it lives

| Piece | Path |
|---|---|
| Settings UI | Settings, Integrations tab (`src/components/settings/`) with each app's connection and drawer copy in the provider registry, `src/lib/integrations/providers.ts` |
| OAuth apps (one entry per provider) | `src/lib/integrations/oauth/apps.ts` (Search Console, GA4, Bing); paid features register more apps |
| OAuth routes | `src/app/api/integrations/oauth/start/route.ts`, `src/app/api/integrations/oauth/callback/route.ts`; state in `src/lib/integrations/oauth/state.ts` |
| OAuth return page | `/oauth-callback` (`src/app/oauth-callback/page.tsx`) |
| API-key connections | `POST /api/integrations/connections` |
| Credential sealing | `src/lib/crypto/connection-secrets.ts` (`sealOAuthData`, `openOAuthData`, `sealSecretRow`), `src/lib/crypto/secret-box.ts` |
| Connection lookup for a workspace route | `src/lib/integrations/workspace-connection.ts` |

## Data

| Table | Columns that matter |
|---|---|
| `connections` | `workspace_id`, `provider`, `provider_category` (`cms`, `plugin`, `productivity` or null), `integration_type`, `is_active`, `is_default`, `config` (non-secret settings; secret-looking fields sealed), `oauth_data` (sealed tokens), `secret_id` -> `secrets` |
| `secrets` | `secret_value` (sealed, AAD `secrets.secret_value:<id>`), `secret_hash`, `key_name`, `provider` |

Browser roles cannot read `connections.oauth_data` or `secrets.secret_value`. See `docs/platform/secrets.md`.

## How OAuth works

1. The browser posts provider and workspace to `/api/integrations/oauth/start`. The route checks the signed-in user is an `admin` or `editor` of the workspace, signs a state (provider, workspace, user, random id, 10-minute expiry, onboarding hints) with HMAC-SHA256 using `OAUTH_STATE_SECRET`, and returns the provider's authorize URL. Google asks for `access_type=offline` and `prompt=consent`.
2. The provider redirects to the app page `/oauth-callback` (redirect URI `<NEXT_PUBLIC_APP_URL>/oauth-callback`, registered with each provider), which posts `code` and `state` to `/api/integrations/oauth/callback`. The route verifies the state, requires the signed-in user to be the one who started the flow (so a link carrying someone else's state cannot attach your account to their workspace), checks edit access again, exchanges the code, and upserts the `connections` row with `oauth_data` sealed by `sealOAuthData`. It leaves `config` alone, so a reconnect keeps GA4's property and events.
3. The page then continues to Home (onboarding), back to where a reconnect started, or Settings, Integrations.
4. Token refresh happens in Node where the token is used (for Google: `getActiveGscToken` in `src/lib/gsc/client.ts` refreshes at 80% of lifetime and writes the new token back sealed; GA4 in `src/lib/ga4/client.ts`). Sign-in and refresh pick the Google client the same way (`googleClient` in `src/lib/integrations/oauth/credentials.ts`).

App environment: `OAUTH_STATE_SECRET`, and per provider a `<PREFIX>_CLIENT_ID` / `<PREFIX>_CLIENT_SECRET` pair: `GOOGLE_SEARCH_CONSOLE`, `GOOGLE_ANALYTICS` (both fall back to `GOOGLE`), `BING_WEBMASTER`, `SLACK`, `WEBFLOW`. A provider without its pair answers 503 "not set up on this Orchly install". Setting up the Google clients: `docs/platform/google-setup.md`.

## Providers

| Provider (`connections.provider`) | Connect | Used for |
|---|---|---|
| `google_search_console` | OAuth (read) | GSC sync to Tinybird, URL Inspection indexing; site chosen via `/api/integrations/gsc/sites`, stored in `gsc_site_configs`. Node creds `GOOGLE_SEARCH_CONSOLE_CLIENT_ID`/`_SECRET`, falling back to `GOOGLE_CLIENT_*` |
| `google_analytics` | OAuth (read-only scopes) | GA4 sync; `/api/integrations/ga4/properties`, `/api/integrations/ga4/events`, `/api/integrations/ga4/conversion-events` |
| `bing_webmaster_tools` | OAuth (read + URL submission) | Bing sync (`src/lib/bing/`), `submit_to_bing` tool; `BING_WEBMASTER_CLIENT_ID`/`_SECRET` in Node |
| `slack` | OAuth (bot) | Paid features: agent notifications and chat |
| `wordpress` | Orchly plugin key (`provider_category = 'plugin'`, one per workspace) | Publishing, page fixes, AI traffic; see `docs/features/wordpress-plugin.md` |
| `webflow` | OAuth or token (`/api/integrations/webflow/token`) | Publishing to CMS collections, page SEO writes; pickers via `/api/integrations/webflow` |
| `ghost` | Admin API key | Publishing, meta fixes; site URL re-checked at send time (`outbound-targets.ts`) |
| `sanity` | API token + project/dataset in config | Publishing (document `_type` from mapping), meta writes (`config.write_fields`) |
| `framer` | Framer Server API key (`framer-api` SDK over WebSocket, Node runtime) | Publishing to CMS collections |
| `cloudflare` | API token (`provider_category = 'plugin'`) | Deploys an AI-traffic Worker to a chosen zone (`/api/ai-traffic/integrations/cloudflare`, `/zones`) |
| `vercel` | API token (`plugin`) | Deploys tracking middleware to a Vercel project (`/api/ai-traffic/integrations/vercel`, `src/lib/ai-traffic/vercel-client.ts`) |

## Things to check

- Connections per provider: `select provider, provider_category, count(*) filter (where is_active) from connections group by 1, 2;`
- Tokens sealed: `oauth_data` values should start with `v2.` (or `v1.`) once encryption is on (`docs/platform/secrets.md`).
- GSC sync failing with 401 usually means a revoked refresh token: the user must reconnect.
- `OAUTH_STATE_SECRET` set in the app environment, or every connect answers 503 (the startup env check warns).

## Gotchas and decisions

- OAuth runs inside the app, so self-hosters deploy no edge functions for it.
- Notion, Airtable and WordPress.com OAuth were dropped with the edge functions: nothing in the app offered them. Their few old rows are untouched.
- The GSC and GA4 connections were historically stored with `provider_category` null or `productivity`; both are valid.
- The shared Google client asks for no Gmail or Sheets scopes.
- `connections.config` is writable from the browser: never treat a URL in it as trusted (see `docs/platform/security.md`).

## Key files

- `src/lib/integrations/oauth/`, `src/app/api/integrations/oauth/`
- `src/app/api/integrations/connections/route.ts`, `src/lib/crypto/connection-secrets.ts`
- `src/lib/gsc/client.ts`, `src/lib/ga4/client.ts`, `src/lib/bing/client.ts`
- `src/lib/integrations/providers.ts`
