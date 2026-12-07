/**
 * A minimal PostgREST-shaped Supabase double for tenancy tests.
 *
 * Every query records its table, select string and filters; when awaited (or `.maybeSingle()` /
 * `.single()`), it asks `resolve` for the rows. The resolver sees exactly what the code under test
 * asked for, so a test can assert that a lookup was scoped by the right columns rather than trusting
 * a canned answer.
 */
export interface FakeQuery {
  table: string;
  select: string;
  filters: Record<string, unknown>;
  inFilters: Record<string, unknown[]>;
  op: 'select' | 'insert' | 'update' | 'upsert' | 'delete';
  payload?: unknown;
}

export type FakeResolver = (q: FakeQuery) => { data: unknown; error?: { message: string; code?: string } | null };

export function fakeSupabase(resolve: FakeResolver) {
  const queries: FakeQuery[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];

  function from(table: string) {
    const q: FakeQuery = { table, select: '', filters: {}, inFilters: {}, op: 'select' };
    queries.push(q);
    const run = (single: boolean) => {
      const res = resolve(q);
      const data = single && Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
      return Promise.resolve({ data, error: res.error ?? null });
    };
    const b: any = {
      select(s = '*') { q.select = s; return b; },
      insert(p: unknown) { q.op = 'insert'; q.payload = p; return b; },
      update(p: unknown) { q.op = 'update'; q.payload = p; return b; },
      upsert(p: unknown) { q.op = 'upsert'; q.payload = p; return b; },
      delete() { q.op = 'delete'; return b; },
      eq(col: string, v: unknown) { q.filters[col] = v; return b; },
      in(col: string, v: unknown[]) { q.inFilters[col] = v; return b; },
      is() { return b; },
      not() { return b; },
      order() { return b; },
      limit() { return b; },
      maybeSingle: () => run(true),
      single: () => run(true),
      then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => run(false).then(onOk, onErr),
    };
    return b;
  }

  const client = {
    from,
    async rpc(fn: string, args: unknown) {
      rpcCalls.push({ fn, args });
      return { data: null, error: null };
    },
  };
  return { client, queries, rpcCalls };
}
