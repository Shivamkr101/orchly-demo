import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetServerEnvForTests, checkServerEnv, envIsEnforced, serverEnv } from '../env';

const COMPLETE = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  TINYBIRD_HOST: 'https://api.us-east.aws.tinybird.co',
  TINYBIRD_READ_TOKEN: 'r',
  TINYBIRD_INGEST_TOKEN: 'i',
  TINYBIRD_DELETE_TOKEN: 'd',
  INNGEST_EVENT_KEY: 'e',
  INNGEST_SIGNING_KEY: 's',
  TURNSTILE_SECRET_KEY: 'ts',
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'tk',
  OAUTH_STATE_SECRET: 'os',
  VISITOR_HASH_SECRET: 'vh',
  UPSTASH_REDIS_REST_URL: 'https://redis.example.com',
  UPSTASH_REDIS_REST_TOKEN: 'u',
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  __resetServerEnvForTests();
});

describe('checkServerEnv', () => {
  it('passes a complete environment', () => {
    expect(checkServerEnv(COMPLETE)).toEqual({ missing: [], invalid: [], warnings: [] });
  });

  it('names missing and empty required variables, never their values', () => {
    const r = checkServerEnv({ ...COMPLETE, INNGEST_EVENT_KEY: undefined, INNGEST_SIGNING_KEY: '  ' });
    expect(r.missing.sort()).toEqual(['INNGEST_EVENT_KEY', 'INNGEST_SIGNING_KEY']);
  });

  it('takes either name of each Supabase key and names the current one when both are absent', () => {
    const current = { ...COMPLETE, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined };
    expect(checkServerEnv({ ...current, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', SUPABASE_SECRET_KEY: 'sb_secret_x' }).missing).toEqual([]);
    expect(checkServerEnv(current).missing).toEqual(['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY']);
  });

  it('warns without Turnstile, and refuses only one of its two keys', () => {
    const off = checkServerEnv({ ...COMPLETE, TURNSTILE_SECRET_KEY: undefined, NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined });
    expect(off).toEqual({ missing: [], invalid: [], warnings: ['TURNSTILE_SECRET_KEY is not set'] });
    expect(checkServerEnv({ ...COMPLETE, TURNSTILE_SECRET_KEY: undefined }).invalid).toEqual([
      'TURNSTILE_SECRET_KEY / NEXT_PUBLIC_TURNSTILE_SITE_KEY (set both or neither)',
    ]);
  });

  it('refuses a named AI provider without its keys, and a compatible server without models', () => {
    expect(checkServerEnv({ ...COMPLETE, AI_PROVIDER: 'openai' }).invalid).toEqual([
      'AI_PROVIDER (openai is named but its keys are not set; see docs/platform/ai-providers.md)',
    ]);
    expect(checkServerEnv({ ...COMPLETE, AI_PROVIDER: 'compatible', AI_BASE_URL: 'http://ollama:11434/v1' }).invalid).toEqual([
      'AI_MODEL_FAST / AI_MODEL_STRONG (an OpenAI-compatible server needs the models it runs)',
    ]);
  });

  it('refuses a named web data provider whose keys are not set', () => {
    expect(checkServerEnv({ ...COMPLETE, WEB_DATA_PROVIDER: 'firecrawl' }).invalid).toEqual([
      'WEB_DATA_PROVIDER (firecrawl is named but its keys are not set; see docs/platform/web-data.md)',
    ]);
    expect(checkServerEnv({ ...COMPLETE, WEB_DATA_PROVIDER: 'firecrawl', FIRECRAWL_API_URL: 'http://firecrawl:3002' }).invalid).toEqual([]);
    expect(checkServerEnv({ ...COMPLETE, WEB_DATA_PROVIDER: 'builtin' }).invalid).toEqual([]);
  });

  it('requires an app URL in production, never guessing one', () => {
    expect(checkServerEnv({ ...COMPLETE, NODE_ENV: 'production' }).missing).toEqual(['NEXT_PUBLIC_APP_URL']);
    expect(checkServerEnv({ ...COMPLETE, NODE_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'app.orchly.ai' }).missing).toEqual([]);
    expect(checkServerEnv({ ...COMPLETE, NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://orchly.example.com' }).missing).toEqual([]);
  });

  it('flags a malformed URL as invalid', () => {
    const r = checkServerEnv({ ...COMPLETE, UPSTASH_REDIS_REST_URL: 'not a url' });
    expect(r.missing).toEqual([]);
    expect(r.invalid[0]).toMatch(/^UPSTASH_REDIS_REST_URL/);
    expect(r.invalid[0]).not.toContain('not a url');
  });

  it('only warns about TINYBIRD_DELETE_TOKEN until it is set in Vercel', () => {
    const r = checkServerEnv({ ...COMPLETE, TINYBIRD_DELETE_TOKEN: undefined });
    expect(r.missing).toEqual([]);
    expect(r.warnings).toEqual(['TINYBIRD_DELETE_TOKEN is not set']);
  });
});

describe('analytics store', () => {
  const TINYBIRD_KEYS = ['TINYBIRD_HOST', 'TINYBIRD_READ_TOKEN', 'TINYBIRD_INGEST_TOKEN', 'TINYBIRD_DELETE_TOKEN'];
  const withoutTinybird = Object.fromEntries(Object.entries(COMPLETE).filter(([k]) => !TINYBIRD_KEYS.includes(k)));

  it('requires the Tinybird variables when ClickHouse is not configured', () => {
    expect(checkServerEnv(withoutTinybird).missing.sort()).toEqual(['TINYBIRD_HOST', 'TINYBIRD_INGEST_TOKEN', 'TINYBIRD_READ_TOKEN']);
  });

  it('requires only CLICKHOUSE_URL when ClickHouse is configured, and nothing of Tinybird', () => {
    expect(checkServerEnv({ ...withoutTinybird, CLICKHOUSE_URL: 'http://clickhouse:8123' })).toEqual({ missing: [], invalid: [], warnings: [] });
    expect(checkServerEnv({ ...withoutTinybird, CLICKHOUSE_URL: 'clickhouse' }).invalid[0]).toMatch(/^CLICKHOUSE_URL/);
  });
});

describe('enforcement', () => {
  it('is on for every production runtime except Vercel Preview and Development', () => {
    expect(envIsEnforced({ NODE_ENV: 'production', VERCEL_ENV: 'production' })).toBe(true);
    expect(envIsEnforced({ NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe(false);
    expect(envIsEnforced({ NODE_ENV: 'production' })).toBe(true); // Docker and other self-hosted runtimes
    expect(envIsEnforced({ NODE_ENV: 'development', VERCEL_ENV: 'production' })).toBe(false);
    expect(envIsEnforced({ NODE_ENV: 'production', VERCEL_ENV: 'production', NEXT_PHASE: 'phase-production-build' })).toBe(false);
  });

  it('serverEnv throws with the missing names in production', () => {
    for (const [k, v] of Object.entries(COMPLETE)) vi.stubEnv(k, v);
    vi.stubEnv('INNGEST_SIGNING_KEY', '');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'app.orchly.ai');
    expect(() => serverEnv()).toThrow(/missing required: INNGEST_SIGNING_KEY/);
  });

  it('serverEnv warns instead of throwing outside production', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [k, v] of Object.entries(COMPLETE)) vi.stubEnv(k, v);
    vi.stubEnv('INNGEST_SIGNING_KEY', '');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(() => serverEnv()).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('INNGEST_SIGNING_KEY'));
  });
});
