# Google setup

Three optional features use a Google OAuth client: signing in with Google, connecting Search Console
and connecting GA4. One client can serve all three; separate clients keep consent screens and quotas
apart. Without any, people sign in with email and password and the two integrations say they are not
set up on this install. Settings, Install, Status shows which of them are on.

| Feature | Variables (first pair set wins) | Redirect URI | Scope |
|---|---|---|---|
| Sign in with Google | `GOOGLE_SIGNIN_CLIENT_ID` / `_SECRET`, then `GOOGLE_CLIENT_ID` / `_SECRET` | `<app URL>/auth-callback` | `openid email profile` |
| Search Console | `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `_SECRET`, then `GOOGLE_CLIENT_ID` / `_SECRET` | `<app URL>/oauth-callback` | `webmasters.readonly` |
| GA4 | `GOOGLE_ANALYTICS_CLIENT_ID` / `_SECRET`, then `GOOGLE_CLIENT_ID` / `_SECRET` | `<app URL>/oauth-callback` | `analytics.readonly` |

`<app URL>` is the install's public URL (`NEXT_PUBLIC_APP_URL`, or the production domain on Vercel).
The two integrations also need `OAUTH_STATE_SECRET` (32 or more random characters), which signs
every connect flow.

## 1. A Google Cloud project

1. In the Google Cloud console, create a project (or pick one) for this install.
2. APIs & Services, Library: enable **Google Search Console API**, **Google Analytics Admin API** and
   **Google Analytics Data API**. Sign-in needs no API.

## 2. The consent screen

Google Auth Platform (APIs & Services, OAuth consent screen):

- **Branding**: the app name and support email people see when they connect. Add the install's
  domain under authorized domains.
- **Audience**: *Internal* if everyone who signs in is in your Google Workspace organization; no
  review is needed. Otherwise *External*.
- **Data access**: add `.../auth/webmasters.readonly` and `.../auth/analytics.readonly`. Both are
  sensitive scopes.

An External app in *Testing* only admits the test users you list, and Google expires its refresh
tokens after seven days, so Search Console and GA4 would need reconnecting every week. For an
External app that stays connected, publish it to *In production*. Google then asks for verification
of the sensitive scopes before people outside your organization can connect without an "unverified
app" warning. Sign-in alone uses no sensitive scope.

## 3. The OAuth client

Clients, Create client, type **Web application**. Under authorized redirect URIs add:

- `https://<your domain>/auth-callback` for sign-in;
- `https://<your domain>/oauth-callback` for Search Console and GA4.

Copy the client ID and secret into the variables above. Every variable is read at run time: on
Docker, recreate the container (`docker compose -f docker/compose.yaml up -d`); on Vercel and
Cloudflare, redeploy.

## 4. Supabase, for sign-in

Orchly runs the Google flow on its own domain and hands Google's ID token to Supabase
(`signInWithIdToken`, `docs/platform/authentication.md`), so Supabase must accept tokens issued to
this client:

- **Supabase Cloud**: Authentication, Sign In / Providers, Google: enable it and put the client ID in
  *Client IDs*. The secret there is only used by Supabase's own redirect flow.
- **Self-hosted Supabase**: on its `auth` service set `GOTRUE_EXTERNAL_GOOGLE_ENABLED=true` and
  `GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID=<client id>`, then restart it.

On `localhost` the sign-in button uses Supabase's own Google flow instead (`signInWithGoogle` in
`src/lib/supabase.ts`); add `<Supabase URL>/auth/v1/callback` to the client's redirect URIs and the
secret to Supabase to use it there.

## Checking it

- The sign-in and sign-up pages show "Sign in with Google" once a sign-in client is set
  (`googleSignin` in `src/lib/public-env.ts`).
- Settings, Integrations: connecting Search Console lists the properties the Google account can
  read; GA4 lists its properties and events.
- `redirect_uri_mismatch` from Google: the URI in the client differs from the one above, often by
  `http` against `https` or a trailing slash. `NEXT_PUBLIC_APP_URL` must be the URL people use.
- Search Console or GA4 asking to reconnect every week: the consent screen is External and in
  Testing (above).
- Sign-in returns to the sign-in page with an error: Supabase rejects the token because the client
  ID is not in its Google provider.

## Key files

- `src/lib/auth/google-signin-client.ts`, `src/app/api/auth/google/start/route.ts`, `src/app/api/auth/google/callback/route.ts`
- `src/lib/integrations/oauth/apps.ts`, `src/lib/integrations/oauth/credentials.ts`
- `src/lib/gsc/client.ts`, `src/lib/ga4/client.ts`
