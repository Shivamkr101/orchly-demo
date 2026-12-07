# Authentication

Orchly uses Supabase Auth (project `<project-ref>`) for people: email and password, and Google sign-in through a custom flow on Orchly's own domain. Sessions live in `@supabase/ssr` cookies. API routes verify the access token locally (ES256 via JWKS, no auth-server round trip) and then resolve the workspace the caller may act on, using membership claims signed into the token when present. Sensitive operations re-check with the auth server. Any account can enroll TOTP MFA. Public API and MCP callers authenticate with API keys or Supabase OAuth tokens (see `docs/features/public-api-and-mcp.md`).

## Where it lives

| Piece | Path |
|---|---|
| Pages | `/signin`, `/signup`, `/reset-password`, `/reset-password/update`, `/auth-callback`, `/accept-invitation`, `/oauth/consent` |
| Components | `src/components/auth/` (`SignUpPage.tsx`, `UpdatePasswordPage.tsx`, `ResetPasswordPage.tsx`, ...), `src/components/settings/TwoFactorSettings.tsx` |
| Browser client + signUp | `src/lib/supabase.ts` |
| Route auth | `src/lib/supabase/api-auth.ts` (`createAuthenticatedClient`, `createStrictlyAuthenticatedClient`, `createAdminClient`) |
| Google sign-in | `src/lib/auth/google-signin.ts`, `src/lib/auth/google-signin-client.ts`, `/api/auth/google/start`, `/api/auth/google/callback` |
| Email link confirm | `src/app/auth/confirm/route.ts`, `src/lib/security/safe-redirect.ts` |
| Membership claims | `src/lib/auth/membership-claims.ts`, the `custom_access_token_hook` function |
| MFA state | `src/lib/auth/mfa-status.ts` |
| Invitations | `POST /api/team/invitations`, `src/lib/team/invite-email.ts`, RPCs `get_invitation_details`, `accept_user_invitation` |
| Route helper | `src/lib/route/index.ts` (`route()`: sign-in, membership, zod input, error shape) |
| Workspace resolvers | `src/lib/workspace-context.ts`, `src/lib/gsc/dashboard.ts`, `src/lib/auth/workspace-access.ts`, others below |

## How it works

### Email and password
1. Sign-up calls `supabase.auth.signUp` with `emailRedirectTo` = `/auth/confirm?next=/`. Passwords must be at least 8 characters (form validation in `SignUpPage.tsx` and `UpdatePasswordPage.tsx`, matching the project setting). Minimum length and leaked-password protection are configured in the Supabase dashboard; `supabase/config.toml` only drives the local stack (it still says 6).
2. The email link lands on `GET /auth/confirm`, which runs `verifyOtp({ type, token_hash })` and redirects to `next` after `safeRedirectPath` (same-origin paths only; `/onboarding` is rewritten to `/`). Failures go to `/signin?error=verification_failed`.
3. On insert into `auth.users`, trigger `create_profile_on_signup` creates the `profiles` row, then `on_auth_user_created` runs `handle_new_user`: it creates an organization, its admin membership, a workspace, the workspace membership and a `brand_profiles` row, unless the address has a pending invitation or the user already has an active org membership. Errors are logged as warnings and never block sign-up.
4. Password reset: `resetPasswordForEmail` with `redirectTo` `/reset-password/update`.

### Google sign-in
1. `GET /api/auth/google/start` creates a random `state` and a PKCE verifier, stores both in an HMAC-signed, HttpOnly, Secure, SameSite=Lax cookie with a `__Host-` name and a 10-minute life, and redirects to Google with `code_challenge` (S256).
2. Google returns to the branded `/auth-callback` page, which posts `{ code, state }` to `POST /api/auth/google/callback`. The code is redeemed only if `state` matches this browser's unexpired signed cookie; the cookie is cleared either way. The ID token is exchanged for a Supabase session.
3. Credentials: `GOOGLE_SIGNIN_CLIENT_ID` / `GOOGLE_SIGNIN_CLIENT_SECRET`, falling back to `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (`src/lib/auth/google-signin-client.ts`). Without either pair the sign-in pages offer email only (`googleSignin` in the public configuration). Setup: `docs/platform/google-setup.md`. Supabase's own Google provider is not used because its consent screen shows the `supabase.co` domain.

### Route authentication
- `createAuthenticatedClient()` verifies the JWT locally with `getClaims()` (about 0.1ms instead of about 290ms for `getUser()`). A revoked session stays valid until the access token expires (1 hour); RLS still validates the JWT on every query.
- `createStrictlyAuthenticatedClient()` calls the auth server. Use it for billing, API-key issuance, and account or member deletion.
- No middleware authenticates (`src/proxy.ts` only routes the API host and sets the CSP): every route authenticates itself. `src/lib/__tests__/route-auth.test.ts` fails CI if a route that imports a service-role client does not call a known auth or tenancy helper (see `docs/platform/security.md`).

### The route helper
App routes are defined with `route()` (`src/lib/route/index.ts`). A route declares who may call it (`member`, the default; `admin`; `user`; `public`) and zod schemas for its query, body and path params, and the helper does the rest once:
- `member` and `admin` read the workspace from the request (`workspace_id` or `workspaceId`, or a slug as `workspace`, `workspace_slug` or `workspaceSlug`, from the path, the query or a JSON body), resolve it with `getWorkspaceContext`, and hand the handler the verified id and the service-role client. A workspace that does not exist answers 403 like one the caller is not in. With `row`, the workspace is the one a row belongs to, read with the caller's own client so another tenant's row is simply not found (404).
- `user` hands over the caller's own client, under RLS; `strict: true` uses `createStrictlyAuthenticatedClient`.
- Input that fails its schema answers 400 naming the field. A handler refuses by throwing `RouteError(status, message)` or an `OpError`; anything else is logged and answered 500 as "Something went wrong", so database and vendor messages never reach the browser.
- Errors are `{ error, code }`. Success is the data itself; a handler that returns nothing answers 204.

### Workspace resolution
- `getWorkspaceContext` (`src/lib/workspace-context.ts`) resolves a workspace by id or slug for the signed-in user, with a short Redis cache. It trusts the `workspace_ids` claim to ALLOW without a membership query; a workspace missing from the claim falls through to Postgres.
- The claims come from the custom access token hook `custom_access_token_hook`: `workspace_ids`, `workspace_admin_ids` (role `admin`; the other role is `editor`), `org_ids` (active memberships), each capped at 50. It must be enabled in the dashboard (Authentication, Hooks); until then tokens carry no claims and everything falls back to Postgres.
- Revocation: membership changes call `invalidateMembership`, which stamps `wsrev:{userId}` in Redis; tokens issued before the stamp are not trusted for membership. Without Redis the claim is ignored.
- Other resolvers, all counted by the route-auth test: `resolveWorkspace` (`src/lib/gsc/dashboard.ts`), `authorizeIntegration` (`src/lib/ai-traffic/integration-auth.ts`), `authorizeShopping` (`src/lib/shopping/api-context.ts`), `resolveWorkspaceAccess` (agent chat).

### Self-hosted signups
- A self-hosted install has an `instance_settings` row; Orchly Cloud has none and is unaffected. The first account becomes `instance_settings.owner_user_id` (trigger `claim_instance_owner`). After that, `enforce_instance_signup` (before insert on `auth.users`) refuses an address with no pending, unexpired invitation unless `open_signup` is on.
- `GET /api/instance/signup` tells the sign-up page whether the install is invite-only and the Team page whether the caller owns it; `PATCH` lets the owner open or close signups (`src/lib/instance/signup.ts`).

### Invitations
1. `POST /api/team/invitations`: caller must be an active admin of the organization; every workspace must belong to it; a seat must be free (`get_organization_subscription_data`, counting pending invites); one pending `organization_members` row per address (updated on resend) with an `invitation_token`.
2. The email is sent through Resend before success is reported; the row is rolled back if sending fails. The link is `/accept-invitation?token=...`.
3. The page reads `get_invitation_details` and accepts with `accept_user_invitation`, which re-checks the caller.

### MFA
- TOTP enrollment in Settings (`TwoFactorSettings.tsx`); `twoFactorState` returns `off`, `verified` (aal2) or `step_up`.

## Data

- `auth.users` (Supabase), `profiles`, `organizations`, `organization_members` (roles, `status`, `invitation_token`), `workspaces`, `workspace_members` (`admin`, `editor`).
- Redis keys: workspace context cache, `wsrev:{userId}` revocation stamps.

## Things to check

- Hook enabled: decode an access token from a signed-in session and look for `workspace_ids`.
- Pending invitations: `select status, count(*) from organization_members group by 1;`
- Email templates in the Supabase dashboard must link to `/auth/confirm?token_hash=...&type=...`.

## Gotchas and decisions

- Local JWT verification trades up to an hour of revocation lag for speed; RLS and strict checks cover the sensitive paths.
- Claims only ever allow; they never deny.
- `/auth/confirm` must keep using `safeRedirectPath`; `next` is attacker-controllable.
- Old edge functions (auth-initiate, auth-callback, send-team-invitation) were replaced by the Next.js routes above.

## Key files

- `src/lib/supabase/api-auth.ts`, `src/lib/workspace-context.ts`, `src/lib/auth/membership-claims.ts`
- `src/lib/auth/google-signin.ts`, `src/app/api/auth/google/callback/route.ts`, `src/app/auth/confirm/route.ts`
- `src/app/api/team/invitations/route.ts`, `src/app/accept-invitation/page.tsx`
