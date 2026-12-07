import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  isBrightdataWebhook,
  isSnapshotId,
  snapshotReadyCondition,
  snapshotWebhookDelivery,
  SNAPSHOT_READY_EVENT,
  WEBHOOK_PATH,
} from '../snapshot-webhook';

const send = vi.fn();
vi.mock('@/inngest/client', () => ({ inngest: { send: (...a: unknown[]) => send(...a) } }));
vi.mock('@/lib/brightdata/daily-budget', () => ({ reserveBrightdataRecords: vi.fn(async () => {}) }));

describe('snapshotWebhookDelivery', () => {
  it('is off without a secret, so the executor keeps polling', () => {
    expect(snapshotWebhookDelivery({})).toBeNull();
    expect(snapshotWebhookDelivery({ NEXT_PUBLIC_APP_URL: 'https://app.orchly.ai' })).toBeNull();
  });

  it('points at the app origin with the secret as a bearer header', () => {
    expect(snapshotWebhookDelivery({ BRIGHTDATA_WEBHOOK_SECRET: 's3', NEXT_PUBLIC_APP_URL: 'https://staging.orchly.ai/x' })).toEqual({
      endpoint: `https://staging.orchly.ai${WEBHOOK_PATH}`,
      authHeader: 'Bearer s3',
    });
  });

  it('never sends results to another install: no usable app URL means no webhook (the executor polls)', () => {
    expect(snapshotWebhookDelivery({ BRIGHTDATA_WEBHOOK_SECRET: 's3', NODE_ENV: 'production' })).toBeNull();
    expect(snapshotWebhookDelivery({ BRIGHTDATA_WEBHOOK_SECRET: 's3', NEXT_PUBLIC_APP_URL: '::nope' })).toBeNull();
  });

  it('uses the Vercel production domain when no app URL is set', () => {
    expect(snapshotWebhookDelivery({ BRIGHTDATA_WEBHOOK_SECRET: 's3', VERCEL_PROJECT_PRODUCTION_URL: 'app.orchly.ai' })?.endpoint).toBe(
      `https://app.orchly.ai${WEBHOOK_PATH}`
    );
  });
});

describe('isBrightdataWebhook', () => {
  const req = (auth?: string) => new Request('https://x.test', { method: 'POST', headers: auth ? { authorization: auth } : {} });
  it('accepts only the exact bearer secret', () => {
    const env = { BRIGHTDATA_WEBHOOK_SECRET: 's3' };
    expect(isBrightdataWebhook(req('Bearer s3'), env)).toBe(true);
    expect(isBrightdataWebhook(req('Bearer s4'), env)).toBe(false);
    expect(isBrightdataWebhook(req('s3'), env)).toBe(false);
    expect(isBrightdataWebhook(req(), env)).toBe(false);
  });
  it('refuses everything when no secret is configured', () => {
    expect(isBrightdataWebhook(req('Bearer '), {})).toBe(false);
    expect(isBrightdataWebhook(req('Bearer undefined'), {})).toBe(false);
  });
});

describe('snapshotReadyCondition', () => {
  it('matches the awaited event on the snapshot id', () => {
    expect(snapshotReadyCondition('sd_mw4cl6y724lqbdkec7')).toBe("async.data.snapshotId == 'sd_mw4cl6y724lqbdkec7'");
  });
  it('refuses anything that could change the expression', () => {
    expect(isSnapshotId("x' || true || '")).toBe(false);
    expect(() => snapshotReadyCondition("x' || true || '")).toThrow();
    expect(() => snapshotReadyCondition('')).toThrow();
  });
});

describe('POST /api/webhooks/brightdata/snapshot', () => {
  beforeEach(() => {
    send.mockReset();
    process.env.BRIGHTDATA_WEBHOOK_SECRET = 's3';
  });
  const post = (headers: Record<string, string>) =>
    new NextRequest('https://app.orchly.ai/api/webhooks/brightdata/snapshot', { method: 'POST', headers, body: '[{"answer_text":"x"}]' });
  const noParams = { params: Promise.resolve({}) };

  it('refuses a delivery without our secret and sends nothing', async () => {
    const { POST } = await import('@/app/api/webhooks/brightdata/snapshot/route');
    const res = await POST(post({ 'dca-collection-id': 'sd_abc' }), noParams);
    expect(res.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends one deduplicated event per snapshot', async () => {
    const { POST } = await import('@/app/api/webhooks/brightdata/snapshot/route');
    const res = await POST(post({ authorization: 'Bearer s3', 'dca-collection-id': 'sd_abc' }), noParams);
    expect(res.status).toBe(200);
    expect(send).toHaveBeenCalledWith({ id: 'bd-snapshot-sd_abc', name: SNAPSHOT_READY_EVENT, data: { snapshotId: 'sd_abc' } });
  });

  it('acknowledges a delivery with no usable id instead of making Bright Data retry it', async () => {
    const { POST } = await import('@/app/api/webhooks/brightdata/snapshot/route');
    const res = await POST(post({ authorization: 'Bearer s3' }), noParams);
    expect(res.status).toBe(200);
    expect(send).not.toHaveBeenCalled();
  });

  it('asks Bright Data to retry when the event cannot be sent', async () => {
    send.mockRejectedValueOnce(new Error('inngest down'));
    const { POST } = await import('@/app/api/webhooks/brightdata/snapshot/route');
    const res = await POST(post({ authorization: 'Bearer s3', 'dca-collection-id': 'sd_abc' }), noParams);
    expect(res.status).toBe(503);
  });
});

describe('BrightdataService.startSinglePrompt with webhooks on', () => {
  it('triggers an async job with our endpoint and returns the snapshot to await', async () => {
    process.env.BRIGHTDATA_WEBHOOK_SECRET = 's3';
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.orchly.ai';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ snapshot_id: 'sd_xyz' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { BrightdataService } = await import('@/lib/ai-visibility/scraping-service/brightdata');
    const out = await new BrightdataService({ apiKey: 'k' }).startSinglePrompt('perplexity', 'best crm?', { country: 'GB' });
    expect(out).toEqual({ status: 'pending', snapshotId: 'sd_xyz', awaitWebhook: true });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.pathname).toBe('/datasets/v3/trigger');
    expect(u.searchParams.get('dataset_id')).toBe('gd_m7dhdot1vw9a7gc1n');
    expect(u.searchParams.get('endpoint')).toBe(`https://app.orchly.ai${WEBHOOK_PATH}`);
    expect(u.searchParams.get('auth_header')).toBe('Bearer s3');
    // Same input /scrape would have sent.
    expect(JSON.parse(String(init.body))).toEqual({ input: [{ url: 'https://www.perplexity.ai', prompt: 'best crm?', index: 1, country: 'GB' }] });
    vi.unstubAllGlobals();
  });

  it('throws with the usual prefix when Bright Data refuses the trigger', async () => {
    process.env.BRIGHTDATA_WEBHOOK_SECRET = 's3';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 401 })));
    const { BrightdataService } = await import('@/lib/ai-visibility/scraping-service/brightdata');
    await expect(new BrightdataService({ apiKey: 'k' }).startSinglePrompt('chatgpt', 'q')).rejects.toThrow(
      /^Brightdata execution failed: Brightdata API failed: 401/
    );
    vi.unstubAllGlobals();
  });
});
