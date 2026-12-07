import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/supabase/db';
import { promptMetaLoader } from '../prompt-meta';

type Row = { id: string; prompt_text: string; tag_ids?: string[]; branding?: string | null; intent?: string | null };

interface FakeQuery {
  select(): FakeQuery;
  eq(): FakeQuery;
  order(): FakeQuery;
  range(): Promise<{ data: Row[] }>;
  in(c: string, ids: string[]): Promise<{ data: Row[] }>;
}

function fakeDb(firstPage: Row[], byId: Record<string, Row>) {
  const calls: string[] = [];
  const db = {
    from: () => {
      const q: FakeQuery = {
        select: () => q, eq: () => q, order: () => q,
        range: () => { calls.push('page'); return Promise.resolve({ data: firstPage }); },
        in: (_c: string, ids: string[]) => { calls.push(`in:${ids.length}`); return Promise.resolve({ data: ids.map((id) => byId[id]).filter(Boolean) }); },
      };
      return q;
    },
  };
  // Only the calls promptMetaLoader makes are faked.
  return { db: db as unknown as Db, calls };
}

describe('promptMetaLoader', () => {
  it('starts the first page before the ids are known and needs nothing else for a small workspace', async () => {
    const { db, calls } = fakeDb([{ id: 'p1', prompt_text: 'one', tag_ids: ['t'], branding: 'branded', intent: null }], {});
    const load = promptMetaLoader(db, 'w');
    expect(calls).toEqual(['page']);
    const out = await load(['p1', 'gone']);
    expect(out.get('p1')).toEqual({ prompt_text: 'one', tag_ids: ['t'], branding: 'branded', intent: null });
    expect(out.has('gone')).toBe(false);
    expect(calls).toEqual(['page']);
  });

  it('fetches the missing ids when the first page was full', async () => {
    const page = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, prompt_text: `t${i}` }));
    const { db, calls } = fakeDb(page, { late: { id: 'late', prompt_text: 'late one' } });
    const out = await promptMetaLoader(db, 'w')(['p1', 'late']);
    expect(out.get('late')?.prompt_text).toBe('late one');
    expect(calls).toEqual(['page', 'in:1']);
  });
});

vi.mock('@/lib/cache/redis-cache', () => ({ claimOnce: vi.fn(), bumpDataVersion: vi.fn() }));
import { claimOnce, bumpDataVersion } from '@/lib/cache/redis-cache';
import { bumpShoppingDataVersion } from '../data-version';

describe('bumpShoppingDataVersion', () => {
  it('bumps only when the throttle is free', async () => {
    vi.mocked(claimOnce).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await bumpShoppingDataVersion('w');
    await bumpShoppingDataVersion('w');
    expect(bumpDataVersion).toHaveBeenCalledTimes(1);
    expect(bumpDataVersion).toHaveBeenCalledWith('w', 'shopping');
  });
});
