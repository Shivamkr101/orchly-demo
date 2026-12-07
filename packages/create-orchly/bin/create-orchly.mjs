#!/usr/bin/env node
// npx create-orchly [folder]: a self-hosted Orchly on Docker, from an empty folder to a running app.
// Clones the public repository, asks for the Supabase project, generates every secret, writes
// docker/.env, applies the database schema and starts the compose stack. Vercel and Cloudflare
// installs use the Deploy buttons instead (docs/platform/deploy-buttons.md).

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs, styleText } from 'node:util';
import { checkAppUrl, checkDatabaseUrl, checkSupabaseUrl, fillEnvFile, generateSecrets, latestRelease, releaseVersion } from '../lib/env-file.mjs';

const REPO = process.env.CREATE_ORCHLY_REPO || 'https://github.com/orchly-ai/orchly';
// The Supabase CLI version the Docker guide pins (docs/platform/self-hosting-docker.md).
const SUPABASE_CLI = 'supabase@3.2.0';

const HELP = `Usage: npx create-orchly [folder] [options]

Sets up Orchly on Docker in [folder] (default: orchly).

Options:
  --ref <branch|tag> What to check out (default: the latest release). A release runs its published
                     image; any other ref is built from the checkout
  --no-start         Write the configuration and apply the schema, but do not start the containers
  -h, --help         Show this

Needs git and Docker (with compose), plus a Supabase project: Supabase Cloud, or Supabase's own
self-hosted stack. On Vercel or Cloudflare, use the Deploy buttons in the README instead.`;

const say = (text = '') => process.stdout.write(`${text}\n`);
const step = (text) => say(`\n${styleText('bold', text)}`);
const fail = (text) => {
  process.stderr.write(`\n${styleText('red', 'create-orchly:')} ${text}\n`);
  process.exit(1);
};

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...options });
  if (r.error) fail(`${cmd} could not start: ${r.error.message}`);
  return r.status === 0;
}

function has(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'ignore' });
  return !r.error && r.status === 0;
}

/**
 * Answers are read as a stream of lines rather than with rl.question, which drops lines that arrive
 * before it is asked: typed ahead, pasted in a block, or piped.
 */
function lineReader() {
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  return {
    async next(prompt) {
      process.stdout.write(prompt);
      const { value, done } = await lines.next();
      if (done) fail('The input ended before setup finished.');
      return value;
    },
    close: () => rl.close(),
  };
}

async function ask(input, question, { check, fallback, optional } = {}) {
  for (;;) {
    const hint = fallback ? styleText('dim', ` (${fallback})`) : optional ? styleText('dim', ' (Enter to skip)') : '';
    const answer = (await input.next(`  ${question}${hint}: `)).trim() || fallback || '';
    if (!answer && optional) return '';
    if (!answer) {
      say(styleText('yellow', '  Required.'));
      continue;
    }
    const problem = check?.(answer);
    if (!problem) return answer;
    say(styleText('yellow', `  That ${problem}.`));
  }
}

/** Supabase answers its auth health check with the key given, so a wrong URL or key shows now. */
async function supabaseAnswers(url, key) {
  try {
    const res = await fetch(new URL('/auth/v1/health', url), { headers: { apikey: key }, signal: AbortSignal.timeout(10_000) });
    return res.ok ? null : `answered ${res.status}`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function main() {
  const { values: opts, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ref: { type: 'string' },
      'no-start': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (opts.help) return say(HELP);

  const dir = resolve(positionals[0] ?? 'orchly');
  if (existsSync(dir) && readdirSync(dir).length) fail(`${dir} exists and is not empty. Pick another folder.`);

  if (!has('git', ['--version'])) fail('git is not installed.');
  if (!opts['no-start'] && !has('docker', ['compose', 'version'])) fail('Docker with compose is not installed or not running.');

  say(styleText('bold', 'Orchly on Docker'));
  say(`This sets up ${dir}. Your Supabase project needs to exist first (supabase.com, or Supabase's self-hosted stack).`);

  step('1. Getting the code');
  const ref = opts.ref ?? latestRelease(spawnSync('git', ['ls-remote', '--tags', '--refs', REPO, 'v*'], { encoding: 'utf8' }).stdout ?? '');
  // A release has a published image; a branch, or a repository with no release yet, is built here.
  const version = releaseVersion(ref);
  say(`  ${ref ? `Checking out ${ref}` : 'No release yet: checking out the default branch'}${version ? '' : ', built from source'}.`);
  const clone = ['clone', '--depth', '1', ...(ref ? ['--branch', ref] : []), REPO, dir];
  if (!run('git', clone)) fail(`Could not clone ${REPO}.`);
  const templatePath = join(dir, 'docker', '.env.example');
  if (!existsSync(templatePath)) fail(`${templatePath} is missing; is ${REPO} the Orchly repository?`);

  const input = lineReader();
  step('2. Where Orchly will answer');
  const appUrl = new URL(await ask(input, 'Public URL of this install', { check: checkAppUrl, fallback: 'http://localhost:3000' })).origin;

  step('3. Supabase');
  say('  From your Supabase project: the URL, and the API keys (Project Settings, API Keys; on a self-hosted');
  say("  stack, ANON_KEY and SERVICE_ROLE_KEY from its .env). The URL must be one browsers and this machine's");
  say('  containers both reach, so not localhost.');
  let supabaseUrl, publicKey, secretKey;
  for (;;) {
    supabaseUrl = new URL(await ask(input, 'Supabase URL', { check: checkSupabaseUrl })).origin;
    publicKey = await ask(input, 'Publishable (anon) key');
    secretKey = await ask(input, 'Secret (service role) key');
    const problem = await supabaseAnswers(supabaseUrl, publicKey);
    if (!problem) break;
    say(styleText('yellow', `  Supabase at ${supabaseUrl} did not accept that key (${problem}). Check them and try again.`));
  }
  say('  For the schema: a Postgres connection string (the project\'s Connect button, Session pooler; on a');
  say('  self-hosted stack, postgresql://postgres.<POOLER_TENANT_ID>:<POSTGRES_PASSWORD>@<host>:5432/postgres).');
  const databaseUrl = await ask(input, 'Connection string', { check: checkDatabaseUrl });

  step('4. Data and AI keys (optional, can be added to docker/.env later)');
  const brightData = await ask(input, 'Bright Data API key (AI Visibility and Shopping)', { optional: true });
  const aiGateway = await ask(input, 'Vercel AI Gateway key (AI analysis)', { optional: true });
  input.close();

  const values = {
    NEXT_PUBLIC_APP_URL: appUrl,
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: secretKey,
    ...generateSecrets(),
    ...(version ? { ORCHLY_VERSION: version } : {}),
    ...(brightData ? { BRIGHTDATA_API_KEY: brightData } : {}),
    ...(aiGateway ? { AI_GATEWAY_API_KEY: aiGateway } : {}),
  };
  const envPath = join(dir, 'docker', '.env');
  writeFileSync(envPath, fillEnvFile(readFileSync(templatePath, 'utf8'), values), { mode: 0o600 });
  chmodSync(envPath, 0o600);
  say(`\n  Wrote ${envPath}, with generated secrets. Keep it: SECRETS_ENCRYPTION_KEY decrypts stored credentials.`);

  step('5. Database schema');
  if (!run('npx', ['--yes', SUPABASE_CLI, 'db', 'push', '--include-seed', `--remote=${databaseUrl}`, '--yes'], { cwd: dir })) {
    fail(`The schema was not applied. Fix the connection string, then run from ${dir}:\n  npx ${SUPABASE_CLI} db push --include-seed --remote "<connection string>"`);
  }

  const up = version
    ? ['compose', '-f', 'docker/compose.yaml', 'up', '-d']
    : ['compose', '-f', 'docker/compose.yaml', '-f', 'docker/compose.build.yaml', 'up', '-d', '--build'];
  if (opts['no-start']) {
    step('Ready');
    say(`  Start it with: cd ${dir} && docker ${up.join(' ')}`);
  } else {
    step(version ? '6. Starting' : '6. Building and starting (the first build takes several minutes)');
    if (!run('docker', up, { cwd: dir })) fail(`docker compose failed. Fix the error above, then run from ${dir}:\n  docker ${up.join(' ')}`);
  }

  step('Next');
  say(`  1. In Supabase, Authentication, URL Configuration: set the Site URL to ${appUrl} and add ${appUrl}/** to the redirect URLs.`);
  say(`  2. Open ${appUrl} and sign up. The first account owns this install; later ones need an invitation.`);
  say('  3. Put a TLS proxy in front of the app before it faces the internet.');
  say(`  Guide: ${REPO}/blob/main/docs/platform/self-hosting-docker.md`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
