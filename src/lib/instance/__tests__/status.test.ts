import { describe, expect, it } from 'vitest';
import { featureStatus } from '../status';

const byId = (env: Record<string, string>) => Object.fromEntries(featureStatus(env).map((f) => [f.id, f]));
const SECRET = 'x'.repeat(32);

describe('featureStatus', () => {
  it('names what each feature needs on an empty environment', () => {
    const f = byId({});
    // Reading websites always works; every other feature needs its keys.
    expect(Object.values(f).filter((x) => x.ready).map((x) => x.id)).toEqual(['web-data']);
    expect(f['search-console'].needs).toEqual(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'OAUTH_STATE_SECRET']);
    expect(f['keyword-data'].needs).toEqual(['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD']);
  });

  it('counts AI as on with any provider, and names what a provider cannot do', () => {
    expect(byId({ VERCEL: '1' }).ai).toMatchObject({ ready: true, limited: false });
    expect(byId({ OPENROUTER_API_KEY: 'k' }).ai).toMatchObject({ ready: true, limited: true });
    expect(byId({ OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' }).ai).toMatchObject({ ready: true, limited: false });
    expect(byId({ ANTHROPIC_API_KEY: 'k' }).ai.detail).toContain('embeddings');
  });

  it('takes a product Google client or the shared one, and still needs the state secret', () => {
    expect(byId({ GOOGLE_ANALYTICS_CLIENT_ID: 'i', GOOGLE_ANALYTICS_CLIENT_SECRET: 's' }).ga4.needs).toEqual(['OAUTH_STATE_SECRET']);
    const f = byId({ GOOGLE_CLIENT_ID: 'i', GOOGLE_CLIENT_SECRET: 's', OAUTH_STATE_SECRET: SECRET });
    expect(f['search-console'].ready && f.ga4.ready).toBe(true);
    expect(f['google-signin'].ready).toBe(true);
    expect(byId({ GOOGLE_SIGNIN_CLIENT_ID: 'i' })['google-signin'].needs).toEqual(['GOOGLE_SIGNIN_CLIENT_ID', 'GOOGLE_SIGNIN_CLIENT_SECRET']);
  });

  it('requires encryption keys of a usable length', () => {
    expect(byId({ SECRETS_ENCRYPTION_KEY: 'short' }).credentials.ready).toBe(false);
    expect(byId({ OUTREACH_ENCRYPTION_KEY: SECRET }).credentials.ready).toBe(true);
  });

  it('marks AI and Bright Data as the main features', () => {
    expect(featureStatus({}).filter((f) => f.core).map((f) => f.id)).toEqual(['ai', 'ai-visibility']);
  });

  it('names the web data provider, and calls the built-in one limited', () => {
    expect(byId({})['web-data']).toMatchObject({ ready: true, limited: true });
    expect(byId({ FIRECRAWL_API_KEY: 'k' })['web-data']).toMatchObject({ limited: false, detail: 'Firecrawl' });
    expect(byId({ BRIGHTDATA_API_KEY: 'k', BRIGHTDATA_UNLOCKER_ZONE: 'z' })['web-data']).toMatchObject({ limited: true });
    expect(byId({ BRIGHTDATA_API_KEY: 'k', BRIGHTDATA_UNLOCKER_ZONE: 'z', BRIGHTDATA_SERP_ZONE: 's' })['web-data'].limited).toBe(false);
  });
});
