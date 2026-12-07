import { describe, it, expect } from 'vitest';
import { deriveSyncState, GIVE_UP_AFTER_FAILURES } from '../sync-state';

/**
 * The rows below are the real shapes this had to get right, taken from production on 31 Aug 2026.
 * Each one was rendering as an identical dashboard of zeros before this existed.
 */
describe('deriveSyncState', () => {
  it('reports nothing for an unconnected source', () => {
    const s = deriveSyncState(false, null, 'Search Console');
    expect(s.state).toBe('not_connected');
    expect(s.message).toBeNull();
  });

  it('treats a just-connected source with no bookkeeping row as syncing', () => {
    const s = deriveSyncState(true, null, 'Search Console');
    expect(s.state).toBe('syncing');
    expect(s.needsReconnect).toBe(false);
  });

  it('keeps a first backfill in "syncing" through transient failures', () => {
    const s = deriveSyncState(true, { last_successful_sync: null, consecutive_failures: 5, error_message: 'GSC searchAnalytics 500: upstream' }, 'Search Console');
    expect(s.state).toBe('syncing');
  });

  // The 3,878-failure site: permission denied since 13 Aug, rendering "Pulling your data" the whole time.
  it('calls a 403 with no successful sync broken, and asks for a reconnect', () => {
    const s = deriveSyncState(true, {
      last_successful_sync: null,
      consecutive_failures: 3878,
      error_message: `GSC searchAnalytics 403: {"error":{"code":403,"message":"User does not have sufficient permission for site 'https://wp-site.example.com/'."}}`,
    }, 'Search Console');
    expect(s.state).toBe('broken');
    expect(s.needsReconnect).toBe(true);
    expect(s.message).toMatch(/permission/i);
  });

  it('calls a never-synced source broken once the scheduler has given up on it', () => {
    const s = deriveSyncState(true, { last_successful_sync: null, consecutive_failures: GIVE_UP_AFTER_FAILURES, error_message: 'GSC searchAnalytics 500: upstream' }, 'Search Console');
    expect(s.state).toBe('broken');
    expect(s.needsReconnect).toBe(true);
  });

  it('does not give up one failure before the scheduler does', () => {
    const s = deriveSyncState(true, { last_successful_sync: null, consecutive_failures: GIVE_UP_AFTER_FAILURES - 1, error_message: 'GSC searchAnalytics 500: upstream' }, 'Search Console');
    expect(s.state).toBe('syncing');
  });

  it('reports a source that synced minutes ago as live, with nothing to say', () => {
    const s = deriveSyncState(true, { last_successful_sync: new Date().toISOString(), consecutive_failures: 0, error_message: null }, 'Search Console');
    expect(s.state).toBe('live');
    expect(s.message).toBeNull();
    expect(s.needsReconnect).toBe(false);
  });

  it('shows the numbers but flags them when access breaks after it had been working', () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const s = deriveSyncState(true, { last_successful_sync: eightDaysAgo, consecutive_failures: 6, error_message: 'GSC searchAnalytics 403: insufficient permission' }, 'Search Console');
    expect(s.state).toBe('stale'); // not 'broken' — there is real data to render
    expect(s.needsReconnect).toBe(true);
    expect(s.lastSyncedAt).toBe(eightDaysAgo);
  });

  it('flags a source that simply has not run lately', () => {
    const s = deriveSyncState(true, { last_successful_sync: new Date(Date.now() - 9 * 86_400_000).toISOString(), consecutive_failures: 0, error_message: null }, 'Analytics');
    expect(s.state).toBe('stale');
    expect(s.needsReconnect).toBe(false);
    expect(s.message).toMatch(/Analytics/);
  });

  it('does not flag a source that synced today just because one job failed', () => {
    // Zaps Studio, 31 Aug 2026: synced successfully today, one failure recorded after it.
    const s = deriveSyncState(true, { last_successful_sync: new Date(Date.now() - 3 * 3_600_000).toISOString(), consecutive_failures: 1, error_message: 'GSC searchAnalytics 500: upstream' }, 'Search Console');
    expect(s.state).toBe('live');
    expect(s.message).toBeNull();
  });

  it('does not call yesterday stale', () => {
    const s = deriveSyncState(true, { last_successful_sync: new Date(Date.now() - 26 * 3_600_000).toISOString(), consecutive_failures: 0, error_message: null }, 'Analytics');
    expect(s.state).toBe('live');
  });
});
