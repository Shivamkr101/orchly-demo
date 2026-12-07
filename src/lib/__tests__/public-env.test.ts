import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { __resetPublicEnvForTests, publicEnv, publicEnvFrom, serializePublicEnv, PUBLIC_ENV_ELEMENT_ID } from '../public-env';
import { reportOnlyCsp } from '../security/csp';
import { apiHostPath } from '../../proxy';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  __resetPublicEnvForTests();
});

describe('publicEnvFrom', () => {
  it('maps the NEXT_PUBLIC_ names and applies defaults', () => {
    const env = publicEnvFrom({
      NEXT_PUBLIC_SUPABASE_URL: ' https://db.example.com ',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
      NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com/',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '  ',
    });
    expect(env).toEqual({
      supabaseUrl: 'https://db.example.com',
      supabaseKey: 'anon',
      appUrl: undefined,
      apiBaseUrl: undefined,
      apiHost: 'api.orchly.ai',
      posthogKey: undefined,
      posthogHost: 'https://eu.i.posthog.com',
      turnstileSiteKey: undefined,
      googleSignin: false,
    });
  });

  it('prefers the publishable Supabase key and falls back to the anon key', () => {
    expect(publicEnvFrom({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon' }).supabaseKey).toBe('sb_publishable_x');
    expect(publicEnvFrom({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ' ', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon' }).supabaseKey).toBe('anon');
  });

  it('says whether Google sign-in is set up without carrying the client', () => {
    const env = publicEnvFrom({ GOOGLE_SIGNIN_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_SIGNIN_CLIENT_SECRET: 'secret' });
    expect(env.googleSignin).toBe(true);
    expect(serializePublicEnv(env)).not.toContain('secret');
    expect(serializePublicEnv(env)).not.toContain('googleusercontent');
    expect(publicEnvFrom({ GOOGLE_CLIENT_ID: 'id' }).googleSignin).toBe(false);
  });
});

describe('publicEnv on the server', () => {
  it('reads process.env at call time, not at build or import time', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://one.example.com');
    expect(publicEnv().appUrl).toBe('https://one.example.com');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://two.example.com');
    expect(publicEnv().appUrl).toBe('https://two.example.com');
  });
});

describe('publicEnv in the browser', () => {
  function stubDocument(text: string | null) {
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === PUBLIC_ENV_ELEMENT_ID && text !== null ? { textContent: text } : null),
    });
  }

  it('reads the block the root layout rendered', () => {
    const rendered = serializePublicEnv(publicEnvFrom({ NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.com', NEXT_PUBLIC_POSTHOG_KEY: 'phc_x' }));
    stubDocument(rendered);
    expect(publicEnv()).toMatchObject({ supabaseUrl: 'https://db.example.com', posthogKey: 'phc_x' });
  });

  it('falls back to defaults without a block, and does not cache that', () => {
    stubDocument(null);
    expect(publicEnv().supabaseUrl).toBe('');
    stubDocument(serializePublicEnv(publicEnvFrom({ NEXT_PUBLIC_SUPABASE_URL: 'https://late.example.com' })));
    expect(publicEnv().supabaseUrl).toBe('https://late.example.com');
  });
});

describe('serializePublicEnv', () => {
  it('cannot close the script element it is rendered into', () => {
    const json = serializePublicEnv(publicEnvFrom({ NEXT_PUBLIC_APP_URL: 'https://x.example.com/</script><script>alert(1)</script>' }));
    expect(json).not.toContain('</script>');
    expect(JSON.parse(json).appUrl).toContain('</script>');
  });
});

describe('reportOnlyCsp', () => {
  it('names the configured Supabase and PostHog hosts', () => {
    const csp = reportOnlyCsp({ supabaseUrl: 'https://db.example.com/', posthogHost: 'https://eu.i.posthog.com' });
    expect(csp).toContain("connect-src 'self' https://db.example.com wss://db.example.com https://eu.i.posthog.com https://eu-assets.i.posthog.com");
  });

  it('keeps only the origin, so a value cannot add a directive', () => {
    const csp = reportOnlyCsp({ supabaseUrl: 'https://db.example.com/x; script-src *', posthogHost: 'not a url' });
    expect(csp).not.toContain('script-src *');
    expect(csp).toContain('https://db.example.com wss://db.example.com');
  });
});

describe('apiHostPath', () => {
  it('maps the public API paths on the API host only', () => {
    expect(apiHostPath('api.example.com', '/v1/pages', 'api.example.com')).toBe('/api/v1/pages');
    expect(apiHostPath('api.example.com', '/v1', 'api.example.com')).toBe('/api/v1');
    expect(apiHostPath('api.example.com', '/mcp', 'api.example.com')).toBe('/api/mcp');
    expect(apiHostPath('api.example.com', '/mcp/sse', 'api.example.com')).toBe('/api/mcp/sse');
    expect(apiHostPath('api.example.com', '/', 'api.example.com')).toBe('/api/v1');
    expect(apiHostPath('api.example.com', '/signin', 'api.example.com')).toBeNull();
    expect(apiHostPath('api.example.com', '/v10', 'api.example.com')).toBeNull();
    expect(apiHostPath('app.example.com', '/mcp', 'api.example.com')).toBeNull();
  });
});

/*
 * Next inlines a literal process.env.NEXT_PUBLIC_* read at build time, which would freeze it into a
 * prebuilt image. Run-time values go through publicEnv(); the edition is a build setting on purpose.
 */
describe('no build-time public env reads', () => {
  const ROOT = path.resolve(import.meta.dirname, '../../..');
  const ALLOWED = new Set(['src/lib/edition/index.ts']);

  function files(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : files(full);
      return /\.(ts|tsx)$/.test(e.name) ? [full] : [];
    });
  }

  it('reads NEXT_PUBLIC_ values only through lib/public-env.ts', () => {
    const dirs = ['src', 'ee'].map((d) => path.join(ROOT, d)).filter((d) => fs.existsSync(d));
    const offenders = dirs
      .flatMap(files)
      .map((f) => path.relative(ROOT, f))
      .filter((f) => !ALLOWED.has(f) && !/^ee\/(.+\/)?(scripts|services)\//.test(f))
      .filter((f) => /process\.env\.NEXT_PUBLIC_/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
