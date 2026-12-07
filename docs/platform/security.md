# Security

How Orchly keeps tenants apart, protects credentials, limits abuse and keeps agents from being steered. No middleware authenticates anything (`src/proxy.ts` only routes the API host and sets the CSP): each route authenticates itself, a static test enforces that, and Postgres RLS is the backstop for anything the browser touches. Service-role code runs only after a resolver has proved the caller's workspace. Customer-supplied URLs go through one hardened fetch. Credentials are sealed with AES-256-GCM before they reach Postgres. Every inbound webhook is signature-checked. Open advisories and dependency findings are tracked in `docs/platform/security-advisories.md`.

## Where it lives

| Concern | Path |
|---|---|
| Route auth test | `src/lib/__tests__/route-auth.test.ts` |
| Session and resolvers | `src/lib/supabase/api-auth.ts`, `src/lib/workspace-context.ts` (see `docs/platform/authentication.md`) |
| Tinybird tenancy | `src/lib/tinybird/tenancy.ts` |
| Outbound fetch | `src/lib/security/safe-fetch/`, `src/lib/security/outbound-targets.ts` |
| Redirects, origins, compare | `src/lib/security/safe-redirect.ts`, `app-origin.ts`, `safe-equal.ts` |
| HTML from third parties | `src/lib/security/markdown-html.ts` |
| Bot check | `src/lib/security/bot-check.ts`, `human-pass.ts`, `turnstile.ts`, `human-check-client.ts` (Cloudflare Turnstile) |
| Credential encryption | `src/lib/crypto/secret-box.ts`, `src/lib/crypto/connection-secrets.ts` (see `docs/platform/secrets.md`) |
| Headers and CSP | `securityHeaders()` in `next.config.js`; the page CSP in `src/lib/security/csp.ts`, sent by `src/proxy.ts` |
| Rate and spend limits | `src/lib/rate-limit/spend.ts`, `src/lib/api/ratelimit.ts` |
| Log and error redaction | `src/lib/observability/capture-error.ts` (`redact`), `src/lib/log.ts` |

## Tenancy

1. **Every route authenticates.** `route-auth.test.ts` scans `src/app/api`: any route importing a service-role client (`getSupabaseAdmin`, `createAdminClient`, `SUPABASE_SERVICE_ROLE_KEY`, ...) must call a known auth helper (a workspace resolver such as `resolveWorkspace`, `authorizeMember`, `getWorkspaceContext`; `isAppOwner`; a signature verifier; `safeEqual`; `authenticatePluginRequest`; the public API pipeline; Inngest `serve`), or a session check plus a membership query in the same file, or sit on a short allowlist with a written reason (public share links, unsubscribes, OAuth callbacks).
2. **Workspace ids from the body are never trusted.** Resolvers prove membership first; handlers then filter every service-role query by the resolved `workspace_id`. Agent chat does this in `resolveWorkspaceAccess` and answers 403 for both "no such workspace" and "not a member".
3. **RLS on every table.** Browser reads and writes run as the user; policies check `workspace_members` / `organization_members`.
4. **SECURITY DEFINER functions** get EXECUTE for `anon` by default in Supabase; new ones must `revoke ... from public, anon` (and usually `authenticated`) and pin search_path. Check with Supabase advisors.
5. **Tinybird:** every endpoint requires `workspace_id`; `assertWorkspaceScoped` (`src/lib/tinybird/tenancy.ts`) refuses calls without a real one, always taken from the resolved session.
6. **Public API:** service role with explicit `workspaceId` filters; API keys are stored as sha256 hashes (see `docs/features/public-api-and-mcp.md`).

## Service-role rules

- Import it only in server code (`src/lib/supabase/lazy-admin.ts` `getSupabaseAdmin`, or `createAdminClient`).
- Resolve and authorize before the first admin query; never pass a client-supplied id straight into a query.
- `outreach_inbox_secrets` and `admin_audit_log` are service-role only (RLS on, no policies; browser roles also hold no grants on `outreach_inbox_secrets`, and `anon` none on `api_keys`). `secrets` lets workspace admins and editors see metadata and delete rows, but its ciphertext columns are not granted to `authenticated`.

## Outbound requests

- `safeFetch` is the only way to fetch a tenant- or content-supplied URL: http(s) only, no credentials in the URL, public addresses only (private, loopback, link-local, CGNAT, metadata names and IPv6-embedded IPv4 refused), at most 5 redirects each re-checked, 20s total timeout, 10 MB streamed cap. On Node the check runs inside the socket's DNS lookup, so the checked address is the one connected to. On Cloudflare Workers the host is checked over DNS-over-HTTPS before each hop. The address cannot be pinned there, so a name rebound between the check and the connect is the remaining gap; a Worker has no private network or metadata service behind it, and Cloudflare refuses raw-IP fetches (error 1003).
- `outbound-targets.ts` re-checks tenant-configured destinations at send time (Slack webhook hosts, Ghost site URLs) because `connections.config` can be edited from the browser.

## Credentials

- Sealed with `sealSecret` / `encryptSecret` and read with `openSecret` / `decryptSecret` in `secret-box.ts` (format `v2.<kid>.<iv>.<ct+tag>`, AAD binds the value to its column and row). Keys: `SECRETS_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY_ID`, `SECRETS_ENCRYPTION_PREVIOUS_KEYS`, `OUTREACH_ENCRYPTION_KEY`. Details, rotation and rollout: `docs/platform/secrets.md`.

## Headers and CSP

- Every response: `X-Content-Type-Options: nosniff`, Referrer-Policy strict-origin-when-cross-origin, `X-Frame-Options: DENY`, a restrictive `Permissions-Policy`, HSTS (2 years, subdomains).
- CSP: frame-ancestors 'none' is enforced on every response; the rest (script, style, connect, frame sources for Supabase, PostHog, Featurebase, Cal.com, video hosts) is `Content-Security-Policy-Report-Only` while violations are reviewed. Scripts still allow `'unsafe-inline'`.
- The Report-Only policy names this install's Supabase and PostHog hosts, so it is built per request (`reportOnlyCsp`, sent by `src/proxy.ts` on page documents only: not on API responses, static files or client navigations). `next.config.js` headers are fixed at build time and hold nothing configurable.
- `securityHeaders()` in `next.config.js` adds `X-Robots-Tag: noindex` to the app on every deploy target.

## Abuse limits

| Limiter | Scope | Where |
|---|---|---|
| Spend (`model`, `image`, `scrape`, `keyword_data`, `embed`) | per user and per workspace per minute | `limitSpend` in `src/lib/rate-limit/spend.ts` |
| Expensive one-click actions ("Run all" prompts, re-reading key pages) | per user and per workspace per hour or day | `limitSpend` (`prompt_run_all`, `site_reread`) |
| Scrapes before a workspace exists (onboarding) | per user per day | `limitSpend` (`onboarding_scrape`) |
| Shared-report PDF export | per share token and per IP | `limitWindow` in `src/lib/rate-limit/spend.ts` |
| Public API and MCP | token bucket per organization by plan | `src/lib/api/ratelimit.ts` |
| Credits | balance checked before any vendor call | `src/lib/services/credits.ts` |
| Bots | Turnstile on credit-spending browser routes: a solved challenge buys a 30-minute pass tied to the user; off without `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `rejectBots` in `bot-check.ts` |

Paid features add their own limiters and webhook checks.

All Redis-backed limiters fall back to a per-instance in-memory window when Redis is missing or fails, so they never fail open.

## Webhook and callback signatures

| Source | Check |
|---|---|
| WordPress plugin | HMAC-SHA256 over timestamp, nonce, method, path and body; nonce claimed once in Redis (`src/lib/wordpress/signature.ts`, `connection.ts`) |
| Inngest | `serve()` in `src/app/api/inngest/route.ts` verifies Inngest's signing key |
| OAuth flows | signed or encrypted `state` with TTL (Google sign-in PKCE cookie, integration OAuth) |

## Agent guardrails

- Approval policy (`src/lib/agent-platform/autonomy.ts`): background runs never run destructive tools and act otherwise, within per-run caps on outbound tools (`perRun`: Slack 3, run_agent 5, run depth 2) and the agent's fixed Slack channel; robots and canonical changes always ask; chat asks for outbound, destructive and (unless auto) spend.
- Third-party text (search results, scraped pages) is marked untrusted where the model reads it.
- Links in articles are checked against what the run actually read (`agent_run_sources`); unverified sources force review before publishing.
- Tool output caps, per-run credit and time ceilings, and idempotent act tools (`src/lib/agent-platform/core/budget.ts`, `core/idempotency.ts`).
- Raw HTML in AI answers and scraped markdown is sanitized before rendering (`markdown-html.ts`).

## Logging

- `redact()` strips JWTs, Bearer/Basic values, common key prefixes (`sk-`, `whsec_`, `polar_`, `xox*-`, ...), `key=value` pairs whose name looks like a secret, and URL credentials. Applied to every log line (`src/lib/log.ts`) and every error sent to PostHog.

## Things to check

- `npx vitest run src/lib/__tests__/route-auth.test.ts` passes (it runs in CI).
- Supabase advisors (security) show no new SECURITY DEFINER functions executable by `anon`.
- CSP reports before switching Report-Only to enforced.

## Gotchas and decisions

- Adding a route with a service-role client and no resolver fails CI; do not silence it with the allowlist unless the route is genuinely public.
- `connections.config` is browser-writable; treat every URL in it as untrusted at use time.
- The public API bypasses RLS by design; tenancy there is only the `workspaceId` filter.

## Key files

- `src/lib/__tests__/route-auth.test.ts`, `src/lib/security/safe-fetch/`, `src/lib/crypto/secret-box.ts`
- `src/lib/rate-limit/spend.ts`, `src/lib/observability/capture-error.ts`, `next.config.js`
