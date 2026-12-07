// Applies supabase/migrations and the seed to the install's database before a deploy builds, so an
// install made with a Deploy button (docs/platform/deploy-buttons.md) gets its schema, and every
// later deploy its new migrations, before the new code serves. Runs from vercel.json's build command and the
// Cloudflare `deploy` script, and does nothing unless the install opts in:
//
//   ORCHLY_MIGRATE_ON_DEPLOY=1   set by the Deploy buttons; Orchly Cloud never sets it
//   ORCHLY_DATABASE_URL          a session-mode Postgres URL; Supabase's Vercel integration
//                                sets POSTGRES_URL_NON_POOLING, which is used when this is unset
//
// The seed (supabase/seed.sql) marks the database as a self-hosted install and is safe to run again.
// On Vercel only Production deploys migrate: a preview build must not change the live schema.
// A failed migration fails the deploy, so the old version keeps serving.

import { spawnSync } from 'node:child_process';

// The CLI version the Docker guide pins (docs/platform/self-hosting-docker.md).
const SUPABASE_CLI = 'supabase@3.2.0';

const env = process.env;

if (env.ORCHLY_MIGRATE_ON_DEPLOY !== '1') process.exit(0);

if (env.VERCEL === '1' && env.VERCEL_ENV !== 'production') {
  console.log(`orchly: skipping database migrations on a ${env.VERCEL_ENV ?? 'non-production'} deploy`);
  process.exit(0);
}

const dbUrl = env.ORCHLY_DATABASE_URL?.trim() || env.POSTGRES_URL_NON_POOLING?.trim();
if (!dbUrl) {
  console.error('orchly: ORCHLY_MIGRATE_ON_DEPLOY is 1 but there is no database URL. Set ORCHLY_DATABASE_URL to the');
  console.error("orchly: Supabase session pooler URL (the project's Connect button, Session pooler).");
  process.exit(1);
}

console.log('orchly: applying database migrations');
const run = spawnSync('npx', ['--yes', SUPABASE_CLI, 'db', 'push', '--include-seed', `--remote=${dbUrl}`, '--yes'], { stdio: 'inherit' });
if (run.status !== 0) {
  console.error('orchly: database migrations failed; the deploy was stopped and the current version keeps serving.');
  process.exit(run.status ?? 1);
}
