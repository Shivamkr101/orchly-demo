import { describe, expect, it } from 'vitest';
import { fetchAllPages } from '../fetch-all';

function table(n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i }));
  const calls: [number, number][] = [];
  const fetchPage = async (from: number, to: number) => {
    calls.push([from, to]);
    return { data: rows.slice(from, to + 1), error: null };
  };
  return { rows, calls, fetchPage };
}

describe('fetchAllPages', () => {
  it('reads past the 1,000-row cap that a bare select stops at', async () => {
    const t = table(2500);
    const out = await fetchAllPages(t.fetchPage);
    expect(out).toHaveLength(2500);
    expect(t.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('stops after an exactly full last page with one empty read', async () => {
    const t = table(2000);
    expect(await fetchAllPages(t.fetchPage)).toHaveLength(2000);
    expect(t.calls).toHaveLength(3);
  });

  it('throws on an error instead of returning what it had', async () => {
    await expect(fetchAllPages(async () => ({ data: null, error: { message: 'boom' } }))).rejects.toThrow('boom');
  });

  it('refuses to loop forever', async () => {
    const t = table(50);
    await expect(fetchAllPages(t.fetchPage, { pageSize: 10, maxRows: 30 })).rejects.toThrow(/more than 30 rows/);
  });
});
