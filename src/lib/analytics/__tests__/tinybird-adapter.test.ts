import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsQueryError } from '../errors';
import { queryEndpoint } from '../query';

/*
 * The Tinybird adapter must call the endpoint API exactly as queryPipe always has: GET with the wire
 * params, POST past ~6 KB of query string, one retry on a transient failure, and the same error text.
 */
const WS = '11111111-1111-1111-1111-111111111111';
const ok = (data: unknown[]) => new Response(JSON.stringify({ data }), { status: 200 });

describe('tinybird adapter', () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    process.env.TINYBIRD_READ_TOKEN = 'test-token';
    process.env.TINYBIRD_HOST = 'https://tb.example.com';
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('GETs the endpoint with params in wire form', async () => {
    fetchSpy.mockResolvedValue(ok([{ a: 1 }]));
    const rows = await queryEndpoint('ai_traffic_kpis', { workspace_id: WS, platform: ['x', 'y'], skipped: undefined, empty: '' });
    expect(rows).toEqual([{ a: 1 }]);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`https://tb.example.com/v0/pipes/ai_traffic_kpis.json?workspace_id=${WS}&platform=x%2Cy`);
    expect(init.headers).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('POSTs a long parameter list', async () => {
    fetchSpy.mockResolvedValue(ok([]));
    await queryEndpoint('overview_kpis', { workspace_id: WS, prompt_ids: Array.from({ length: 300 }, () => WS) });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://tb.example.com/v0/pipes/overview_kpis.json');
    expect(init.method).toBe('POST');
    expect(String(init.body)).toContain('prompt_ids=');
  });

  it('retries a 5xx once and reports the status and body', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('busy', { status: 503 })).mockResolvedValueOnce(ok([{ b: 2 }]));
    expect(await queryEndpoint('ai_traffic_kpis', { workspace_id: WS })).toEqual([{ b: 2 }]);

    fetchSpy.mockResolvedValue(new Response('bad param', { status: 400 }));
    const err = await queryEndpoint('ai_traffic_kpis', { workspace_id: WS }, { retry: false }).catch((e) => e);
    expect(err).toBeInstanceOf(AnalyticsQueryError);
    expect(err.message).toBe('Tinybird pipe ai_traffic_kpis failed: 400 bad param');
    expect(err.status).toBe(400);
  });

  it('never falls back to a default host', async () => {
    delete process.env.TINYBIRD_HOST;
    await expect(queryEndpoint('ai_traffic_kpis', { workspace_id: WS }, { retry: false })).rejects.toThrow(/TINYBIRD_HOST not configured/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses an unscoped read before any request', async () => {
    await expect(queryEndpoint('ai_traffic_kpis', { date_from: '2026-01-01' })).rejects.toThrow(/workspace_id/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
