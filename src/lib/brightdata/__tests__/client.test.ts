import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrightDataError, parseBody, readSnapshot, scrapeDataset } from '../client';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('parseBody', () => {
  it('reads a JSON array, a single object and JSON lines alike', () => {
    expect(parseBody('[{"a":1},{"a":2}]').records).toEqual([{ a: 1 }, { a: 2 }]);
    expect(parseBody('{"a":1,"b":2,"c":3}').records).toEqual([{ a: 1, b: 2, c: 3 }]);
    expect(parseBody('{"a":1}\n\n{"a":2}\nnot json\n').records).toEqual([{ a: 1 }, { a: 2 }]);
    expect(parseBody('').records).toEqual([]);
  });

  it('recognises a queued collection and a snapshot still being built', () => {
    expect(parseBody('{"snapshot_id":"s_1","message":"queued"}')).toEqual({ records: [], snapshotId: 's_1' });
    expect(parseBody('{"status":"running","message":"not ready"}')).toEqual({ records: [], pending: true });
  });
});

describe('client', () => {
  it('returns records from a synchronous scrape and a snapshot id from a queued one', async () => {
    vi.stubEnv('BRIGHTDATA_API_KEY', 'k');
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(url);
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer k');
      return url.includes('dataset_id=sync')
        ? new Response('{"x":1}\n{"x":2}', { status: 200 })
        : new Response('{"snapshot_id":"s_9","message":"queued"}', { status: 202 });
    });
    await expect(scrapeDataset({ what: 'test', datasetId: 'sync', input: [{}] })).resolves.toEqual({ kind: 'records', records: [{ x: 1 }, { x: 2 }] });
    await expect(scrapeDataset({ what: 'test', datasetId: 'async', input: [{}] })).resolves.toEqual({ kind: 'snapshot', snapshotId: 's_9' });
    expect(calls[0]).toContain('notify=false');
  });

  it('reads a ready snapshot, null while it is building, and names failures', async () => {
    vi.stubEnv('BRIGHTDATA_API_KEY', 'k');
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/snapshot/ready')) return new Response('[{"y":1}]', { status: 200 });
      if (url.includes('/snapshot/building')) return new Response('{"status":"running"}', { status: 202 });
      return new Response('bad key', { status: 401 });
    });
    await expect(readSnapshot('poll', 'ready')).resolves.toEqual([{ y: 1 }]);
    await expect(readSnapshot('poll', 'building')).resolves.toBeNull();
    await expect(readSnapshot('poll', 'broken')).rejects.toThrow(/poll failed: HTTP 401 - bad key/);
  });

  it('refuses to call without a key', async () => {
    vi.stubEnv('BRIGHTDATA_API_KEY', '');
    await expect(readSnapshot('poll', 's')).rejects.toBeInstanceOf(BrightDataError);
  });
});
