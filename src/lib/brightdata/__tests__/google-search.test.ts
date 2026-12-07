import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ scrapeDataset: vi.fn(), readSnapshot: vi.fn(), zoneRequest: vi.fn() }));
vi.mock('@/lib/brightdata/client', () => client);
vi.mock('@/lib/brightdata/daily-budget', () => ({ reserveBrightdataRecords: vi.fn() }));

import { performBrightDataGoogleSearch } from '../google-search';

describe('performBrightDataGoogleSearch fallback', () => {
  beforeEach(() => {
    client.scrapeDataset.mockRejectedValue(new Error('dataset down'));
    client.zoneRequest.mockResolvedValue({ organic: [{ link: 'https://example.com/', title: 'Example', description: '' }] });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('answers from the SERP API zone the install names', async () => {
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'serp_acme');
    const result = await performBrightDataGoogleSearch({ keyword: 'acme widgets' });
    expect(client.zoneRequest).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ zone: 'serp_acme' }));
    expect(result.organic?.[0]?.link).toBe('https://example.com/');
  });

  it('reports the dataset error when no zone is set', async () => {
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', '');
    await expect(performBrightDataGoogleSearch({ keyword: 'acme widgets' })).rejects.toThrow('dataset down');
    expect(client.zoneRequest).not.toHaveBeenCalled();
  });
});
