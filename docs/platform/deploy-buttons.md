# Deploy buttons

The README has one-click buttons for Vercel and Cloudflare Workers. Each copies the public repository
(github.com/orchly-ai/orchly) into the person's own Git account, asks for the keys the app cannot
start without, builds it, and applies the database schema on the way. Docker has no button; it has
its own guide (`self-hosting-docker.md`).

Both paths need accounts at the same services, made before pressing the button:

| Service | What to create | What the button asks for |
|---|---|---|
| Supabase | A project (Vercel can create it for you) | Project URL, publishable key, secret key |
| Tinybird | A Forward workspace, then deploy `tinybird/` to it (below) | API host, a read token, an ingest token |
| Upstash | A Redis database | REST URL and REST token |
| Inngest | An app (sign up, the free tier works) | Event key and signing key |

Plus one random value, `VISITOR_HASH_SECRET` (`openssl rand -hex 32`), and `BRIGHTDATA_API_KEY`
(`brightdata-setup.md`). The app starts without the Bright Data key, but AI Visibility collects no
answers until it is set, so both buttons ask for it up front. Everything else in `.env.example` is
optional and can be added later; its comments say which feature each one turns on.

## The analytics schema (both paths)

Tinybird's schema lives in `tinybird/`. Deploy it once to the new workspace, and again after an
upgrade that changes it (the release notes say so):

```bash
git clone https://github.com/orchly-ai/orchly && cd orchly/tinybird
tb login            # pick the new workspace
tb --cloud deploy
```

Then create the read and ingest tokens as `docs/platform/tinybird-tokens.md` describes.

## Vercel

The button opens Vercel's clone flow with:

- **Supabase from the Vercel Marketplace.** Vercel creates the project (or connects an existing one)
  and sets `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and
  `POSTGRES_URL_NON_POOLING` itself. The app accepts these names as well as the legacy anon and
  service-role names (`src/lib/public-env.ts`, `src/lib/supabase/secret-key.ts`).
- **The required keys** above, typed into the form.
- **`ORCHLY_MIGRATE_ON_DEPLOY=1`**, filled in. With it, `vercel.json`'s build command runs
  `scripts/db/migrate-on-deploy.mjs` first: `supabase db push --include-seed` against
  `POSTGRES_URL_NON_POOLING`. The first deploy builds the schema from empty; each later Production
  deploy applies new migrations before the new code serves. Preview deploys never migrate, and a
  failed migration fails the deploy, so the previous version keeps serving.

The app URL needs no variable on Vercel: it falls back to the project's production domain
(`src/lib/app-url.ts`). Set `NEXT_PUBLIC_APP_URL` once a custom domain is added. AI models run
through Vercel AI Gateway, which authenticates with the project's OIDC token; no key is needed.

Vercel Pro is required: the Inngest endpoint runs for up to 800 seconds (`vercel.json`), past the
Hobby plan's limit.

After the first deploy:

1. **Inngest.** In Inngest, sync the app at `https://<your domain>/api/inngest`. Installing Inngest's
   Vercel integration does this on every deploy instead.
2. **Supabase auth URLs.** In Supabase, Authentication, URL Configuration, set the Site URL to the
   app's domain and add `https://<your domain>/**` to the redirect URLs.
3. **Sign up.** The first account becomes the install's owner; later accounts need an invitation
   (`self-hosting-docker.md`, "Who can sign up").
4. **Check it.** Settings, Install, Status shows whether every service answers and which optional
   features are still off, naming the variables they need. It also has the optional sign-up for
   release and security emails (`telemetry.md`).
5. **Google.** Add a Google OAuth client for Google sign-in, Search Console and GA4
   (`google-setup.md`). The Bright Data key was asked for by the button; if it was left out, add it
   and redeploy (`brightdata-setup.md`).

## Cloudflare

The button opens Cloudflare's deploy flow, which reads the repository:

| What it reads | From |
|---|---|
| The Worker, its bindings and the R2 bucket to create | `wrangler.jsonc` |
| The secrets to ask for, with their descriptions | `.dev.vars.example`, `cloudflare.bindings` in `package.json` |
| Build command | `npm run build`. Workers Builds sets `WORKERS_CI=1`, and `next.config.js` then builds for Workers |
| Deploy command | `npm run deploy`: migrations (when enabled), OpenNext's bundle of that build, `opennextjs-cloudflare deploy` |

It needs a Workers Paid plan (Browser Rendering and the 64 MiB Worker size). Workers Builds keeps
build variables apart from the Worker's secrets, so the migration step is opt-in there: add
`ORCHLY_MIGRATE_ON_DEPLOY=1` and `ORCHLY_DATABASE_URL` (the Supabase project's Connect button,
Session pooler) as build variables to get it. Without them, apply the schema once from a checkout:

```bash
npx supabase@3.2.0 db push --include-seed --remote "<session pooler URL>"
```

Off Vercel, AI calls need `AI_GATEWAY_API_KEY` (`wrangler secret put AI_GATEWAY_API_KEY`). Then do
the same steps as on Vercel: sync Inngest, set the Supabase auth URLs, sign up, check the Status page.

What runs differently on Workers (saved results are off) is in `cloudflare.md`.

## Keeping it true

- `src/lib/__tests__/deploy-buttons.test.ts` checks that `.dev.vars.example`, the `cloudflare.bindings`
  descriptions and the Vercel button's `env` list in `README.md` ask for exactly what `src/lib/env.ts`
  requires, plus its `RECOMMENDED` list (the Bright Data key). A new required variable fails it until
  all three name it.
- The Supabase CLI version is pinned in `scripts/db/migrate-on-deploy.mjs` and in the Docker guide;
  bump both together.
