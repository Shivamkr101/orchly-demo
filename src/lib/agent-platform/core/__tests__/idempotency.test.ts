import { describe, it, expect, vi } from 'vitest';
import { idempotencyKey, runOnce } from '../idempotency';

describe('idempotencyKey', () => {
  it('is stable across key ORDER, because the model does not emit a fixed order', () => {
    const a = idempotencyKey('run:1:turn:0', 'publish_content', { title: 'x', status: 'draft' });
    const b = idempotencyKey('run:1:turn:0', 'publish_content', { status: 'draft', title: 'x' });
    expect(a).toBe(b);
  });

  it('separates different inputs, tools, turns and runs', () => {
    const base = idempotencyKey('run:1:turn:0', 'publish_content', { title: 'x' });
    expect(base).not.toBe(idempotencyKey('run:1:turn:0', 'publish_content', { title: 'y' }));
    expect(base).not.toBe(idempotencyKey('run:1:turn:0', 'send_slack_message', { title: 'x' }));
    expect(base).not.toBe(idempotencyKey('run:1:turn:1', 'publish_content', { title: 'x' }));
    expect(base).not.toBe(idempotencyKey('run:2:turn:0', 'publish_content', { title: 'x' }));
  });

  it('ignores undefined values so an omitted optional matches an explicit undefined', () => {
    expect(idempotencyKey('s', 't', { a: 1, b: undefined })).toBe(idempotencyKey('s', 't', { a: 1 }));
  });
});

/**
 * A hand-rolled Supabase double. Only the four calls runOnce makes are modelled, which is enough to
 * exercise the branch that actually matters: what happens on the SECOND attempt of a retried turn.
 */
function fakeDb() {
  const rows = new Map<string, any>();
  return {
    rows,
    from() {
      let key = '';
      const api: any = {
        insert(row: any) {
          if (rows.has(row.idempotency_key)) return Promise.resolve({ error: { code: '23505' } });
          rows.set(row.idempotency_key, { ...row, created_at: new Date().toISOString() });
          return Promise.resolve({ error: null });
        },
        select() { return api; },
        update(patch: any) { api._patch = patch; return api; },
        delete() { api._delete = true; return api; },
        eq(_col: string, val: string) {
          key = val;
          if (api._delete) { rows.delete(key); return Promise.resolve({ error: null }); }
          if (api._patch) { rows.set(key, { ...rows.get(key), ...api._patch }); return Promise.resolve({ error: null }); }
          return api;
        },
        maybeSingle() { return Promise.resolve({ data: rows.get(key) ?? null }); },
      };
      return api;
    },
  } as any;
}

const params = (db: any) => ({ db, scope: 'run:1:turn:0', tool: 'publish_content', workspaceId: 'w', input: { title: 'x' } });

describe('runOnce', () => {
  it('runs the side effect once and replays the stored result on a retry', async () => {
    const db = fakeDb();
    const fn = vi.fn().mockResolvedValue({ ok: true, data: { url: 'https://example.com/post' } });

    const first = await runOnce(params(db), fn);
    const second = await runOnce(params(db), fn);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it('lets a FAILED call be retried rather than poisoning the key forever', async () => {
    const db = fakeDb();
    const fn = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'CMS 500' })
      .mockResolvedValueOnce({ ok: true, data: { url: 'ok' } });

    const first = await runOnce(params(db), fn);
    expect(first.ok).toBe(false);

    const second = await runOnce(params(db), fn);
    expect(second.ok).toBe(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('treats a different input as a different side effect', async () => {
    const db = fakeDb();
    const fn = vi.fn().mockResolvedValue({ ok: true });
    await runOnce(params(db), fn);
    await runOnce({ ...params(db), input: { title: 'other' } }, fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('runs the tool anyway when the ledger is unreachable', async () => {
    const broken = { from() { throw new Error('db down'); } } as any;
    const fn = vi.fn().mockResolvedValue({ ok: true });
    const res = await runOnce(params(broken), fn);
    expect(res.ok).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
