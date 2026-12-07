/**
 * The server's environment, validated once: the required variables plus the optional ones worth
 * typing (`.env.example` lists all). Most call sites read `process.env` directly; `serverEnv()` is for
 * new code and `reportServerEnv()` for the startup check. Enforced on production runtimes, so a
 * self-hosted install missing a variable stops and names it; builds and Vercel previews only warn.
 */
import { z } from 'zod';
import { analyticsBackend } from '@/lib/analytics/backend';
import { appUrl } from '@/lib/app-url';
import type { WebDataVendor } from '@/lib/web-data/types';
import { webDataConfigured } from '@/lib/web-data/vendor';
import { AI_PROVIDERS, aiProviderConfigured, type AiProviderName } from '@/lib/ai/provider';

const required = z.string().trim().min(1, 'is required');
const requiredUrl = z.string().trim().url('must be a URL');
const optional = z.string().trim().optional();

const schema = z.object({
  // Supabase. Each key has two names (checked below): the current one and the legacy one.
  NEXT_PUBLIC_SUPABASE_URL: requiredUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optional,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optional,
  SUPABASE_SECRET_KEY: optional,
  SUPABASE_SERVICE_ROLE_KEY: optional,

  // The analytics store is checked by analyticsIssues below: Tinybird or ClickHouse, by environment.
  TINYBIRD_DELETE_TOKEN: optional,

  // Inngest (the SDK reads these itself; src/inngest/client.ts falls back to dev keys outside production)
  INNGEST_EVENT_KEY: required,
  INNGEST_SIGNING_KEY: required,

  // Keys the hash that stands in for a visitor's IP in AI Traffic (lib/ai-traffic/track.ts). Its own
  // secret, so rotating any other credential leaves visitor counts alone.
  VISITOR_HASH_SECRET: required,

  // Upstash Redis (caches, rate limits, workspace context)
  UPSTASH_REDIS_REST_URL: requiredUrl,
  UPSTASH_REDIS_REST_TOKEN: required,

  // Optional: features degrade or switch off without them.
  // The AI provider (lib/ai/provider.ts): AI_PROVIDER names one; unset, the first configured wins.
  AI_PROVIDER: z.enum(AI_PROVIDERS).optional(),
  AI_GATEWAY_API_KEY: optional,
  OPENROUTER_API_KEY: optional,
  OPENAI_API_KEY: optional,
  ANTHROPIC_API_KEY: optional,
  GOOGLE_GENERATIVE_AI_API_KEY: optional,
  AI_BASE_URL: z.string().trim().url('must be a URL').optional(),
  AI_API_KEY: optional,
  AI_MODEL_FAST: optional,
  AI_MODEL_STRONG: optional,
  AI_EMBEDDING_MODEL: optional,
  // lib/app-url resolves it (or Vercel's production domain); checked below, not here.
  NEXT_PUBLIC_APP_URL: z.string().trim().url('must be a URL').optional(),
  NEXT_PUBLIC_POSTHOG_KEY: optional,
  NEXT_PUBLIC_POSTHOG_HOST: optional,
  POLAR_API_KEY: optional,
  RESEND_API_KEY: optional,
  OUTREACH_ENCRYPTION_KEY: optional,
  SECRETS_ENCRYPTION_KEY: optional,
  SECRETS_ENCRYPTION_KEY_ID: optional,
  SECRETS_ENCRYPTION_PREVIOUS_KEYS: optional,
  APP_OWNER_EMAILS: optional,
  // Signs the state of OAuth connect flows (Search Console, Bing, GA4, Slack...). Without it none can start.
  OAUTH_STATE_SECRET: optional,
  POSTGRES_URL: optional,
  BRIGHTDATA_API_KEY: optional,
  // Bright Data snapshot webhooks (src/lib/brightdata/snapshot-webhook.ts). Unset: the prompt executor polls.
  BRIGHTDATA_WEBHOOK_SECRET: optional,
  DATAFORSEO_LOGIN: optional,
  DATAFORSEO_PASSWORD: optional,
  // Web data (lib/web-data): WEB_DATA_PROVIDER names one; unset, the first configured wins, else the built-in one.
  WEB_DATA_PROVIDER: z.enum(['context-dev', 'firecrawl', 'brightdata', 'builtin']).optional(),
  CONTEXT_DEV_API_KEY: optional,
  FIRECRAWL_API_KEY: optional,
  FIRECRAWL_API_URL: z.string().trim().url('must be a URL').optional(),
  BRIGHTDATA_UNLOCKER_ZONE: optional,
  SLACK_SIGNING_SECRET: optional,
  // Turnstile, the human check on credit-spending routes. Both or neither; off without them.
  TURNSTILE_SECRET_KEY: optional,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: optional,
  BETTERSTACK_HEARTBEATS: optional,
  // Bearer secret that makes /api/health/jobs name what failed. Unset: it answers with a status code only.
  HEALTH_CHECK_SECRET: optional,
  // The daily install ping (src/lib/telemetry/install-ping.ts): 1 turns it off; the Docker image sets the path.
  ORCHLY_TELEMETRY_DISABLED: optional,
  ORCHLY_DEPLOY_PATH: optional,
});

export type ServerEnv = z.infer<typeof schema>;

/** Supabase's keys by their current name and the legacy one (public-env.ts, supabase/secret-key.ts). */
const SUPABASE_KEYS = [
  ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
] as const;

/** Optional variables that deserve a warning when absent. */
const WARN_IF_MISSING: (keyof ServerEnv)[] = ['TURNSTILE_SECRET_KEY', 'OAUTH_STATE_SECRET'];

/*
 * The analytics store (docs/platform/analytics.md). CLICKHOUSE_URL selects ClickHouse and then
 * only its variables are required; without it Tinybird's are. TINYBIRD_DELETE_TOKEN is not yet set
 * in Vercel, so it warns (without it every selective Tinybird delete throws).
 */
const tinybirdSchema = z.object({
  TINYBIRD_HOST: requiredUrl,
  TINYBIRD_READ_TOKEN: required,
  TINYBIRD_INGEST_TOKEN: required,
});
const TINYBIRD_WARN = ['TINYBIRD_DELETE_TOKEN'];
const clickhouseSchema = z.object({
  CLICKHOUSE_URL: requiredUrl,
  CLICKHOUSE_USER: optional,
  CLICKHOUSE_PASSWORD: optional,
  CLICKHOUSE_DATABASE: optional,
});

function analyticsIssues(env: Record<string, string | undefined>) {
  const clickhouse = analyticsBackend(env) === 'clickhouse';
  const res = (clickhouse ? clickhouseSchema : tinybirdSchema).safeParse(env);
  const warnings = clickhouse ? [] : TINYBIRD_WARN.filter((k) => !env[k]?.trim()).map((k) => `${k} is not set`);
  return { issues: res.success ? [] : res.error.issues, warnings };
}

export interface EnvReport {
  /** Required variables that are absent or empty. */
  missing: string[];
  /** Present but malformed (e.g. a URL that is not one). */
  invalid: string[];
  /** Optional variables worth flagging. */
  warnings: string[];
}

/** Check an environment without throwing. Values are never included, only names. */
export function checkServerEnv(env: Record<string, string | undefined> = process.env): EnvReport {
  const res = schema.safeParse(env);
  const analytics = analyticsIssues(env);
  const missing: string[] = [];
  const invalid: string[] = [];
  const issues = [...(res.success ? [] : res.error.issues), ...analytics.issues];
  if (issues.length) {
    for (const issue of issues) {
      const name = String(issue.path[0]);
      const raw = env[name];
      if (raw === undefined || raw.trim() === '') missing.push(name);
      else invalid.push(`${name} (${issue.message})`);
    }
  }
  // Either name of each Supabase key will do; the report names the current one.
  for (const [current, legacy] of SUPABASE_KEYS) {
    if (!env[current]?.trim() && !env[legacy]?.trim()) missing.push(current);
  }
  // Links, the Cloudflare Worker and tracking snippets point at the app URL; never guess it.
  try {
    appUrl(env);
  } catch {
    missing.push('NEXT_PUBLIC_APP_URL');
  }
  // One Turnstile key without the other leaves the check half-configured: browsers never solve it, or
  // the server never asks for it.
  if (Boolean(env.TURNSTILE_SECRET_KEY?.trim()) !== Boolean(env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim())) {
    invalid.push('TURNSTILE_SECRET_KEY / NEXT_PUBLIC_TURNSTILE_SITE_KEY (set both or neither)');
  }
  const named = env.WEB_DATA_PROVIDER?.trim() as WebDataVendor | undefined;
  if (named && res.success && !webDataConfigured(named, env)) {
    invalid.push(`WEB_DATA_PROVIDER (${named} is named but its keys are not set; see docs/platform/web-data.md)`);
  }
  const ai = env.AI_PROVIDER?.trim() as AiProviderName | undefined;
  if (ai && res.success && !aiProviderConfigured(ai, env)) {
    invalid.push(`AI_PROVIDER (${ai} is named but its keys are not set; see docs/platform/ai-providers.md)`);
  }
  if (ai === 'compatible' && !(env.AI_MODEL_FAST?.trim() || env.AI_MODEL_STRONG?.trim())) {
    invalid.push('AI_MODEL_FAST / AI_MODEL_STRONG (an OpenAI-compatible server needs the models it runs)');
  }
  const warnings = [...analytics.warnings, ...WARN_IF_MISSING.filter((k) => !env[k]?.trim()).map((k) => `${k} is not set`)];
  return { missing: [...new Set(missing)], invalid: [...new Set(invalid)], warnings };
}

/** A production runtime (not a build, not a Vercel Preview or Development deploy). */
export function envIsEnforced(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== 'production' || env.NEXT_PHASE === 'phase-production-build') return false;
  return env.VERCEL_ENV === undefined || env.VERCEL_ENV === 'production';
}

export function describeEnvReport(r: EnvReport): string {
  const parts: string[] = [];
  if (r.missing.length) parts.push(`missing required: ${r.missing.join(', ')}`);
  if (r.invalid.length) parts.push(`invalid: ${r.invalid.join(', ')}`);
  return `[env] ${parts.join('; ')}. See .env.example.`;
}

let cached: ServerEnv | null = null;
let warned = false;

/**
 * The validated server environment. Throws, listing every missing or invalid name, when enforced
 * (see envIsEnforced); elsewhere it warns once and returns what is there.
 */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const report = checkServerEnv();
  const broken = report.missing.length > 0 || report.invalid.length > 0;
  if (broken && envIsEnforced()) throw new Error(describeEnvReport(report));
  if (!warned) {
    warned = true;
    if (broken) console.warn(describeEnvReport(report));
    for (const w of report.warnings) console.warn(`[env] ${w}`);
  }
  cached = process.env as unknown as ServerEnv;
  return cached;
}

/**
 * The startup check (src/instrumentation.ts). Throws when enforced, so a misconfigured install fails
 * at once with every missing name; otherwise warns. Only variables nothing works without are
 * required; feature keys are optional and warn.
 */
export function reportServerEnv(): EnvReport {
  const report = checkServerEnv();
  const broken = report.missing.length > 0 || report.invalid.length > 0;
  if (broken) {
    const msg = describeEnvReport(report);
    if (envIsEnforced()) throw new Error(`${msg} This production deploy is misconfigured.`);
    console.warn(msg);
  }
  for (const w of report.warnings) console.warn(`[env] ${w}`);
  warned = true;
  return report;
}

/** Test hook. */
export function __resetServerEnvForTests() {
  cached = null;
  warned = false;
}
