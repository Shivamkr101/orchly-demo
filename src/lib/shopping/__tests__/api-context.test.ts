import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/workspace-context', () => ({ getWorkspaceContext: vi.fn() }));
vi.mock('@/lib/entitlements/server', () => ({ workspaceCanAccess: vi.fn() }));
vi.mock('@/lib/cache/redis-cache', () => ({ withViewCache: vi.fn(), hashParams: (p: unknown) => JSON.stringify(p) }));

import { viewParams, previousFrom, selectBrand, viewTtl, basePipeParams, assembleContext, type BrandInfo } from '../api-context';
import type { Db } from '@/lib/supabase/db';

const wctx = {
  trackedBrands: [{ brand_id: 'b1', name: 'Acme', domain: 'acme.com', kind: 'own' }],
  topics: [{ id: 't1', name: 'Shoes' }],
};

describe('viewParams', () => {
  it('normalises dates and lists so equivalent requests share a cache entry', () => {
    const a = viewParams(new URLSearchParams('workspace_id=w&start_date=2026-09-01T00:00:00&end_date=2026-09-29&model=b,a&topic_id=all&junk=1'), wctx);
    const b = viewParams(new URLSearchParams('end_date=2026-09-29&start_date=2026-09-01&model=a,b'), wctx);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ start_date: '2026-09-01', model: 'a,b' });
    expect(a).not.toHaveProperty('topic_id');
    expect(a).not.toHaveProperty('junk');
  });
  it('changes with the brands or topics the payload is labelled with', () => {
    const sp = new URLSearchParams('start_date=2026-09-01&end_date=2026-09-29');
    expect(viewParams(sp, wctx).ctx).not.toEqual(viewParams(sp, { ...wctx, topics: [{ id: 't1', name: 'Boots' }] }).ctx);
  });
  it('keys a view on its extra params only when asked', () => {
    const sp = new URLSearchParams('start_date=2026-09-01&end_date=2026-09-29&granularity=week');
    expect(viewParams(sp, wctx)).not.toHaveProperty('granularity');
    expect(viewParams(sp, wctx, ['granularity'])).toHaveProperty('granularity', 'week');
  });
});

describe('windows', () => {
  it('previous window has the same number of days, ending the day before', () => {
    expect(previousFrom('2026-09-15', '2026-09-28')).toBe('2026-09-01');
    expect(previousFrom('2026-03-01', '2026-03-01')).toBe('2026-02-28');
  });
  it('a prompt scope shortens the TTL', () => {
    expect(viewTtl(new URLSearchParams('tag_id=x'))).toBeLessThan(viewTtl(new URLSearchParams('')));
    expect(viewTtl(new URLSearchParams('branding=all'))).toBe(viewTtl(new URLSearchParams('')));
  });
});

describe('context', () => {
  const brands = new Map<string, BrandInfo>([
    ['own', { brand_id: 'own', name: 'Acme', domain: 'acme.com', isPrimary: true, kind: 'own' }],
    ['c', { brand_id: 'c', name: 'Rival', domain: 'www.rival.com', isPrimary: false, kind: 'competitor' }],
  ]);
  it('selects a brand by domain, then name, else own', () => {
    expect(selectBrand(brands, null, 'rival.com')).toBe('c');
    expect(selectBrand(brands, 'rival', null)).toBe('c');
    expect(selectBrand(brands, 'nobody', null)).toBe('own');
  });
  it('builds pipe params from the context', () => {
    const ctx = assembleContext({
      supabase: {} as Db, workspaceId: 'w', brands: [], topics: [], merchantsById: new Map(), promptIds: ['p'],
      startDate: '2026-09-01', endDate: '2026-09-29', platform: 'chatgpt,gemini', topicId: 'all',
    });
    expect(basePipeParams(ctx)).toEqual({ workspace_id: 'w', date_from: '2026-09-01', date_to: '2026-09-29', platform: ['chatgpt', 'gemini'], prompt_ids: ['p'] });
  });
});
