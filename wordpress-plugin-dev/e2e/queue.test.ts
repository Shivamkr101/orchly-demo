import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearDebugLog, connect, KEY, mockConfig, mockRequests, mockReset, orchlyNotices, php } from './helpers';

const pending = () => php(`echo Orchly\\Tracking\\Queue::pending_count();`);

function push(count: number): void {
  php(
    `for ($i = 0; $i < ${count}; $i++) {
       Orchly\\Tracking\\Queue::push(array('url' => home_url('/queued-' . $i . '/'), 'path' => '/queued-' . $i . '/', 'userAgent' => 'GPTBot/1.2', 'statusCode' => 200, 'referrer' => '', 'timestamp' => gmdate('c')));
     }`,
  );
}

const flush = () => php(`Orchly\\Tracking\\Queue::flush();`);

describe('AI traffic outbox', () => {
  beforeAll(async () => {
    clearDebugLog();
    await connect();
    php(`Orchly\\Tracking\\Queue::clear();`);
  });

  afterAll(async () => {
    await mockConfig({ trackStatus: 200 });
    php(`Orchly\\Tracking\\Queue::clear(); wp_clear_scheduled_hook('orchly_flush_events');`);
    expect(orchlyNotices()).toEqual([]);
  });

  it('sends queued visits as one signed batch and empties the queue', async () => {
    await mockReset({ key: KEY });
    push(5);
    expect(pending()).toBe('5');
    flush();
    const sent = await mockRequests('/api/ai-traffic/track');
    expect(sent).toHaveLength(1);
    expect(sent[0].signature).toBe('valid');
    expect(sent[0].body).toHaveLength(5);
    expect(pending()).toBe('0');
  });

  it('keeps visits while Orchly is down and delivers them when it is back', async () => {
    await mockReset({ key: KEY, trackStatus: 503 });
    push(3);
    flush();
    expect(pending()).toBe('3');
    expect(php(`echo wp_next_scheduled('orchly_flush_events') ? 'scheduled' : 'none';`)).toBe('scheduled');

    await mockConfig({ trackStatus: 200 });
    flush();
    expect(pending()).toBe('0');
    const sent = await mockRequests('/api/ai-traffic/track');
    expect(sent).toHaveLength(2);
    expect(sent[1].body).toHaveLength(3);
  });

  it('gives up on a visit after five failed sends', async () => {
    await mockReset({ key: KEY, trackStatus: 503 });
    push(1);
    for (let i = 0; i < 5; i++) flush();
    expect(pending()).toBe('0');
    expect(await mockRequests('/api/ai-traffic/track')).toHaveLength(5);
  });

  it('drops a malformed batch rather than retrying it forever', async () => {
    await mockReset({ key: KEY, trackStatus: 400 });
    push(2);
    flush();
    expect(pending()).toBe('0');
  });

  it('drops queued visits, which hold visitor IPs, when Orchly is disconnected', async () => {
    await mockReset({ key: KEY });
    push(2);
    php(`Orchly\\Settings::disconnect();`);
    expect(pending()).toBe('0');
    await connect();
  });
});
