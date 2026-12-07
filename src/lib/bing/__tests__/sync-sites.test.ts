import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncEachBingSite, describeBingError, type BingSite } from '../sync-sites';
import { getBingAccessToken } from '../client';
import { deriveSyncState } from '@/lib/organic/sync-state';

const A: BingSite = { workspace_id: 'ws-a', site_url: 'https://a.example/' };
const B: BingSite = { workspace_id: 'ws-b', site_url: 'https://b.example/' };
const C: BingSite = { workspace_id: 'ws-c', site_url: 'https://c.example/' };

describe('syncEachBingSite', () => {
  it('keeps syncing the sites after one that fails (the 25 Aug stall)', async () => {
    const ran: string[] = [];
    const recorded: [string, string][] = [];
    const res = await syncEachBingSite(
      [A, B, C],
      async (s) => {
        ran.push(s.site_url);
        if (s === A) throw new Error('Bing token refresh 400: {"error":"invalid_grant"}');
        return { totals: 10 };
      },
      async (s, msg) => {
        recorded.push([s.site_url, msg]);
      },
    );
    expect(ran).toEqual([A.site_url, B.site_url, C.site_url]);
    expect(res.synced).toBe(2);
    expect(res.failed).toEqual([{ ...A, error: 'Bing token refresh 400: {"error":"invalid_grant"}' }]);
    expect(recorded).toEqual([[A.site_url, 'Bing token refresh 400: {"error":"invalid_grant"}']]);
  });

  it('counts a skipped site as skipped, not synced', async () => {
    const res = await syncEachBingSite([A], async () => ({ skipped: 'nothing to do' }), async () => {});
    expect(res).toEqual({ synced: 0, skipped: 1, failed: [] });
  });

  it('a failure to record the error does not stop the next site', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ran: string[] = [];
    const res = await syncEachBingSite(
      [A, B],
      async (s) => {
        ran.push(s.site_url);
        if (s === A) throw new Error('boom');
      },
      async () => {
        throw new Error('db down');
      },
    );
    expect(ran).toEqual([A.site_url, B.site_url]);
    expect(res.synced).toBe(1);
    expect(res.failed).toHaveLength(1);
    err.mockRestore();
  });

  it('trims long provider errors', () => {
    expect(describeBingError(new Error('x'.repeat(2000)))).toHaveLength(500);
    expect(describeBingError('plain')).toBe('plain');
  });
});

describe('a recorded Bing failure reaches the Organic view', () => {
  it('a dead refresh token after a good sync reads as stale + reconnect, with the last good date', () => {
    const lastGood = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const s = deriveSyncState(
      true,
      { last_successful_sync: lastGood, error_message: 'Bing token refresh 400: {"error":"invalid_grant"} (must reconnect Bing Webmaster Tools)' },
      'Bing',
    );
    expect(s.state).toBe('stale');
    expect(s.needsReconnect).toBe(true);
    expect(s.lastSyncedAt).toBe(lastGood);
  });

  it('a missing connection on a never-synced site reads as broken', () => {
    const s = deriveSyncState(
      true,
      { last_successful_sync: null, error_message: 'No active Bing connection for this site. Reconnect Bing Webmaster Tools (must reconnect).' },
      'Bing',
    );
    expect(s.state).toBe('broken');
  });
});

describe('getBingAccessToken refresh failures', () => {
  afterEach(() => vi.unstubAllGlobals());

  const expired = {
    id: 'conn-1',
    workspace_id: 'ws-a',
    oauth_data: { access_token: 'old', refresh_token: 'rt', expires_in: 3600, issued_at: Date.now() - 86_400_000 },
  };

  it('an invalid_grant refresh says the account must be reconnected', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 })));
    const db = { from: vi.fn() } as any;
    await expect(getBingAccessToken(db, expired)).rejects.toThrow(/invalid_grant.*must reconnect/);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('an app-credential failure does not blame the customer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"invalid_client"}', { status: 401 })));
    await expect(getBingAccessToken({ from: vi.fn() } as any, expired)).rejects.toThrow(/^Bing token refresh 401: \{"error":"invalid_client"\}$/);
  });

  it('persists the rotated refresh token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'new', refresh_token: 'rt2', expires_in: 3600 })));
    const eq = vi.fn(async () => ({ error: null }));
    const update = vi.fn(() => ({ eq }));
    const db = { from: vi.fn(() => ({ update })) } as any;
    await expect(getBingAccessToken(db, expired)).resolves.toBe('new');
    expect((update.mock.calls[0] as any[])[0].oauth_data.refresh_token).toBe('rt2');
    expect(eq).toHaveBeenCalledWith('id', 'conn-1');
  });
});
