import { beforeEach, describe, expect, it, vi } from 'vitest';

const claims = new Set<string>();
const bumps: string[] = [];
vi.mock('@/lib/cache/redis-cache', () => ({
  claimOnce: vi.fn(async (key: string) => {
    if (claims.has(key)) return false;
    claims.add(key);
    return true;
  }),
  bumpDataVersion: vi.fn(async (ws: string, domain: string) => { bumps.push(`${ws}:${domain}`); }),
}));

import { noteTrafficIngest, TRAFFIC_BUMP_INTERVAL_SECONDS } from '../freshness';
import { claimOnce } from '@/lib/cache/redis-cache';

describe('noteTrafficIngest', () => {
  beforeEach(() => { claims.clear(); bumps.length = 0; vi.mocked(claimOnce).mockClear(); });

  it('bumps each workspace once per interval, however many visits land', async () => {
    await noteTrafficIngest(['a', 'a', 'b', '']);
    await noteTrafficIngest(['a', 'b']);
    expect(bumps.sort()).toEqual(['a:traffic', 'b:traffic']);
    expect(vi.mocked(claimOnce)).toHaveBeenCalledWith('dvthrottle:traffic:a', TRAFFIC_BUMP_INTERVAL_SECONDS);
  });

  it('bumps again once the interval has passed (the claim expired)', async () => {
    await noteTrafficIngest(['a']);
    claims.clear();
    await noteTrafficIngest(['a']);
    expect(bumps).toEqual(['a:traffic', 'a:traffic']);
  });

  it('never throws', async () => {
    vi.mocked(claimOnce).mockRejectedValueOnce(new Error('redis down'));
    await expect(noteTrafficIngest(['a'])).resolves.toBeUndefined();
  });
});
