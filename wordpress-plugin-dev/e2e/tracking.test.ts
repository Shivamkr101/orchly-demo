import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearDebugLog, connect, KEY, mockReset, orchlyNotices, page, php, SITE, useSeoPlugin, waitForMock } from './helpers';

const GPTBOT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)';
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/127 Safari/537.36';

async function beacon(fields: Record<string, string>, ip: string) {
  return fetch(`${SITE}/wp-admin/admin-ajax.php`, {
    method: 'POST',
    headers: { 'User-Agent': BROWSER, 'X-Forwarded-For': ip, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ action: 'orchly_track', ...fields }),
  });
}

describe('AI traffic tracking', () => {
  beforeAll(async () => {
    clearDebugLog();
    // Visits must not depend on an SEO plugin or a pending flush an earlier file left behind.
    useSeoPlugin(null);
    await connect();
    php(`Orchly\\Tracking\\Queue::clear(); wp_clear_scheduled_hook('orchly_flush_events');`);
  });

  afterAll(() => {
    expect(orchlyNotices()).toEqual([]);
  });

  it('sends an AI crawler visit with status, path, country and visitor IP', async () => {
    await mockReset({ key: KEY });
    await page('/', { 'User-Agent': GPTBOT, 'CF-IPCountry': 'DE', 'X-Forwarded-For': '8.8.4.4' });
    const events = await waitForMock('/api/ai-traffic/track', (r) => String(r.body?.userAgent ?? r.body?.[0]?.userAgent ?? '').includes('GPTBot'));
    expect(events.length).toBeGreaterThan(0);
    const sent = Array.isArray(events[0].body) ? events[0].body[0] : events[0].body;
    expect(sent).toMatchObject({ path: '/', statusCode: 200, country: 'DE', ip: '8.8.4.4' });
    expect(events[0].signature).toBe('valid');
    expect(events[0].headers['x-api-key']).toBeUndefined();
    expect(JSON.stringify(events[0])).not.toContain(KEY);
  });

  it('records the real status code for a crawler hitting a missing page', async () => {
    await mockReset({ key: KEY });
    await page('/definitely-not-a-page-e2e/', { 'User-Agent': GPTBOT });
    const events = await waitForMock('/api/ai-traffic/track');
    const sent = Array.isArray(events[0]?.body) ? events[0].body[0] : events[0]?.body;
    expect(sent?.statusCode).toBe(404);
  });

  it('sends nothing for an ordinary visitor', async () => {
    await mockReset({ key: KEY });
    await page('/', { 'User-Agent': BROWSER });
    const events = await waitForMock('/api/ai-traffic/track', () => true, 5_000);
    expect(events).toEqual([]);
  });

  it('prints the referral script on pages', async () => {
    const { html } = await page('/');
    expect(html).toContain('id="orchly-referrals"');
    expect(html).toContain('admin-ajax.php');
  });

  it('forwards an AI assistant referral from the beacon', async () => {
    await mockReset({ key: KEY });
    const res = await beacon({ url: `${SITE}/hello-world/`, referrer: 'https://chatgpt.com/' }, '1.1.1.1');
    expect(res.status).toBe(200);
    const events = await waitForMock('/api/ai-traffic/track');
    const sent = Array.isArray(events[0]?.body) ? events[0].body[0] : events[0]?.body;
    expect(sent).toMatchObject({ referrer: 'https://chatgpt.com/', path: '/hello-world/' });
  });

  it('forwards a ChatGPT click that only carries utm_source', async () => {
    await mockReset({ key: KEY });
    await beacon({ url: `${SITE}/hello-world/?utm_source=chatgpt.com`, referrer: '' }, '9.9.9.9');
    const events = await waitForMock('/api/ai-traffic/track');
    const sent = Array.isArray(events[0]?.body) ? events[0].body[0] : events[0]?.body;
    expect(sent?.url).toContain('utm_source=chatgpt.com');
  });

  it('rejects beacons for another host and rate-limits floods', async () => {
    expect((await beacon({ url: 'https://evil.example/x', referrer: 'https://chatgpt.com/' }, '2.2.2.2')).status).toBe(400);
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) {
      statuses.push((await beacon({ url: `${SITE}/`, referrer: 'https://chatgpt.com/' }, '5.5.5.5')).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});
