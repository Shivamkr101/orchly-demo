import { afterEach, describe, expect, it, vi } from 'vitest';

async function load(env: string | undefined) {
  vi.resetModules();
  if (env === undefined) delete process.env.BETTERSTACK_HEARTBEATS;
  else process.env.BETTERSTACK_HEARTBEATS = env;
  return import('@/lib/observability/heartbeat');
}

describe('pingHeartbeat', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BETTERSTACK_HEARTBEATS;
  });

  it('pings the mapped URL and skips unmapped jobs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('OK'));
    vi.stubGlobal('fetch', fetchMock);
    const hb = await load(JSON.stringify({ 'gsc-daily-sync': 'https://hb.example/abc' }));
    expect(hb.hasHeartbeat('gsc-daily-sync')).toBe(true);
    expect(hb.hasHeartbeat('ga4-daily-sync')).toBe(false);
    await hb.pingHeartbeat('ga4-daily-sync');
    await hb.pingHeartbeat('gsc-daily-sync');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://hb.example/abc');
  });

  it('never throws on a failed ping or bad config', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const hb = await load(JSON.stringify({ job: 'https://hb.example/x' }));
    await expect(hb.pingHeartbeat('job')).resolves.toBeUndefined();
    const bad = await load('{not json');
    expect(bad.hasHeartbeat('job')).toBe(false);
  });
});
