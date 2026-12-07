import { afterEach, describe, expect, it, vi } from 'vitest';
import { editionFrom } from '@/lib/edition';

async function load(edition: string) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ORCHLY_EDITION', edition);
  const features = await import('../features');
  const platforms = await import('../platforms');
  return { ...features, ...platforms };
}

async function loadServer(edition: string) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ORCHLY_EDITION', edition);
  return import('../server');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('editionFrom', () => {
  it('is cloud only when asked for explicitly', () => {
    expect(editionFrom('cloud')).toBe('cloud');
    expect(editionFrom(' Cloud ')).toBe('cloud');
    expect(editionFrom(undefined)).toBe('community');
    expect(editionFrom('enterprise')).toBe('community');
  });
});

describe('canRunPlatform', () => {
  it('needs Bright Data for answers, and an Anthropic-serving provider for Claude', async () => {
    const { canRunPlatform } = await loadServer('community');
    expect(canRunPlatform('chatgpt', {})).toBe(false);
    expect(canRunPlatform('chatgpt', { BRIGHTDATA_API_KEY: 'k' })).toBe(true);
    expect(canRunPlatform('claude', { BRIGHTDATA_API_KEY: 'k', OPENAI_API_KEY: 'k' })).toBe(false);
    expect(canRunPlatform('claude', { ANTHROPIC_API_KEY: 'k' })).toBe(true);
  });
});

describe('cloud edition', () => {
  it('gates features by plan tier', async () => {
    const { canAccessFeature } = await load('cloud');
    expect(canAccessFeature('Free Trial', 'shopping')).toBe(false);
    expect(canAccessFeature('Pro', 'shopping')).toBe(true);
  });

  it('limits platforms to the entitlement and defaults to the base three', async () => {
    const { allowedPlatforms } = await load('cloud');
    expect(allowedPlatforms(['claude'], null)).toEqual(['chatgpt', 'google-ai-overview', 'perplexity']);
    expect(allowedPlatforms(['claude'], ['chatgpt', 'claude'])).toEqual(['claude']);
  });

  it('reads the platforms from the plan', async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: ['chatgpt', 'claude'] }) } as never;
    const { entitledPlatforms } = await loadServer('cloud');
    expect(await entitledPlatforms(db, 'ws')).toEqual(['chatgpt', 'claude']);
  });
});

describe('community edition', () => {
  it('opens every feature regardless of plan', async () => {
    const { canAccessFeature } = await load('community');
    expect(canAccessFeature(null, 'shopping')).toBe(true);
    expect(canAccessFeature(null, 'ai_traffic')).toBe(true);
  });

  it('allows any platform but still defaults to the base three', async () => {
    const { allowedPlatforms } = await load('community');
    expect(allowedPlatforms(['claude', 'gemini'], null)).toEqual(['claude', 'gemini']);
    expect(allowedPlatforms(null, null)).toEqual(['chatgpt', 'google-ai-overview', 'perplexity']);
    expect(allowedPlatforms(['not-a-platform'], null)).toEqual(['chatgpt', 'google-ai-overview', 'perplexity']);
  });

  it('keeps the base three as the default when every platform is open', async () => {
    const { allowedPlatforms, ALL_PLATFORMS } = await load('community');
    expect(allowedPlatforms(null, ALL_PLATFORMS)).toEqual(['chatgpt', 'google-ai-overview', 'perplexity']);
    expect(allowedPlatforms(['claude'], ALL_PLATFORMS.filter((p) => p !== 'claude'))).toEqual(['chatgpt', 'google-ai-overview', 'perplexity']);
  });

  it('runs every platform, and Claude only when the AI provider serves it', async () => {
    const db = { rpc: vi.fn() } as never;
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('AI_GATEWAY_API_KEY', '');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    let { entitledPlatforms } = await loadServer('community');
    expect(await entitledPlatforms(db, 'ws')).toEqual(['chatgpt', 'google-ai-overview', 'perplexity', 'gemini', 'google-ai-mode']);

    vi.stubEnv('AI_GATEWAY_API_KEY', 'gw-test');
    ({ entitledPlatforms } = await loadServer('community'));
    expect(await entitledPlatforms(db, 'ws')).toContain('claude');
    expect((db as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled();
  });

  it('takes the API limit from the environment', async () => {
    vi.stubEnv('ORCHLY_API_HOURLY_LIMIT', '250');
    const { apiHourlyLimit } = await load('community');
    expect(apiHourlyLimit(null)).toBe(250);
  });
});
