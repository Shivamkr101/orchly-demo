import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkServerEnv } from '../env';

// The Deploy buttons ask for what the app refuses to start without, plus the keys every install needs
// for its main feature (docs/platform/deploy-buttons.md).

const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** What a production install on Tinybird must set, as the startup check names it. */
const required = checkServerEnv({ NODE_ENV: 'production' }).missing.sort();

/** Optional to start, but AI Visibility collects nothing without it, so both buttons ask for it. */
const RECOMMENDED = ['BRIGHTDATA_API_KEY'];
const asked = [...required, ...RECOMMENDED].sort();

/** Set by Supabase's Vercel Marketplace integration, which the Vercel button adds. */
const FROM_SUPABASE_INTEGRATION = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY'];

describe('Deploy to Cloudflare', () => {
  it('asks for every required variable and the recommended ones, and only those', () => {
    const fromFile = read('.dev.vars.example')
      .split('\n')
      .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
      .map((line) => line.slice(0, line.indexOf('=')));
    expect(fromFile.sort()).toEqual(asked);
  });

  it('describes each one', () => {
    const bindings = JSON.parse(read('package.json')).cloudflare.bindings as Record<string, { description: string }>;
    expect(Object.keys(bindings).sort()).toEqual(asked);
    for (const b of Object.values(bindings)) expect(b.description.length).toBeGreaterThan(10);
  });
});

describe('Deploy with Vercel', () => {
  const url = /\(https:\/\/vercel\.com\/new\/clone\?([^)]+)\)/.exec(read('README.md'))?.[1];

  it('asks for the required variables Vercel does not set, the recommended ones and the migration switch', () => {
    const env = new URLSearchParams(url).get('env')?.split(',') ?? [];
    // Vercel resolves the app URL from the project's production domain (src/lib/app-url.ts).
    const expected = required.filter((name) => !FROM_SUPABASE_INTEGRATION.includes(name) && name !== 'NEXT_PUBLIC_APP_URL');
    expect(env.sort()).toEqual([...expected, ...RECOMMENDED, 'ORCHLY_MIGRATE_ON_DEPLOY'].sort());
  });

  it('adds Supabase and turns migrations on', () => {
    const params = new URLSearchParams(url);
    expect(JSON.parse(params.get('stores') ?? '[]')).toEqual([{ type: 'integration', integrationSlug: 'supabase', productSlug: 'supabase' }]);
    expect(JSON.parse(params.get('envDefaults') ?? '{}')).toEqual({ ORCHLY_MIGRATE_ON_DEPLOY: '1' });
  });
});
