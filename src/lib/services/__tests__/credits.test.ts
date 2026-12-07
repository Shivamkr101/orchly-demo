import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  InsufficientCreditsError,
  chargeRunUsage,
  getCreditStatus,
  isBillable,
  isInsufficientCredits,
  requireCredits,
} from '../credits';

// Plans and credits apply only on Orchly Cloud, so these run as Cloud whichever tree they are in.
vi.mock('@/lib/edition', async (original) => ({ ...(await original<typeof import('@/lib/edition')>()), EDITION: 'cloud', isCloud: true }));

/*
 * The credit gate (services/credits.ts) against a fake Supabase client. The ledger itself lives in
 * Postgres (get_credit_status, charge_run_usage, consume_credits); what is pinned here is the
 * TypeScript side's decision about when to refuse, when to let work through, and what it sends.
 */

type RpcResult = { data: unknown; error: { message: string } | null };

function fakeDb(opts: {
  balances?: Record<string, number | null>;
  rpc?: Record<string, RpcResult>;
  workspaces?: { id: string; organization_id: string }[];
} = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const db = {
    calls,
    async rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult> {
      calls.push({ fn, args });
      if (fn === 'get_credit_status') {
        const bal = opts.balances?.[args.p_org_id as string];
        if (bal === undefined) return { data: null, error: { message: 'lookup failed' } };
        if (bal === null) return { data: [], error: null };
        return { data: [{ granted: 1000, used: 1000 - bal, held: 0, available: bal, monthly_credits: 1000, pct_used: 0, has_grants: true }], error: null };
      }
      return opts.rpc?.[fn] ?? { data: null, error: null };
    },
    from(table: string) {
      expect(table).toBe('workspaces');
      let ids: string[] = [];
      const q = {
        select: () => q,
        in: (_col: string, v: string[]) => { ids = v; return q; },
        then: (resolve: (r: { data: unknown[] }) => void) =>
          resolve({ data: (opts.workspaces ?? []).filter((w) => ids.includes(w.id)) }),
      };
      return q;
    },
  };
  return db as typeof db & SupabaseClient;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('requireCredits', () => {
  it('lets billable work through when the balance covers the estimate', async () => {
    const db = fakeDb({ balances: { 'org-1': 100 } });
    await expect(requireCredits(db, 'org-1', 'agent-chat', 100)).resolves.toBeUndefined();
  });

  it('refuses with InsufficientCreditsError carrying the shortfall', async () => {
    const db = fakeDb({ balances: { 'org-1': 5 } });
    const err = await requireCredits(db, 'org-1', 'agent-chat', 20).catch((e) => e);
    expect(err).toBeInstanceOf(InsufficientCreditsError);
    expect(err).toMatchObject({ needed: 20, available: 5, organizationId: 'org-1', code: 'INSUFFICIENT_CREDITS' });
    expect(isInsufficientCredits(err)).toBe(true);
  });

  it('refuses an organization at zero, provisioned or not', async () => {
    const db = fakeDb({ balances: { 'org-1': 0 } });
    await expect(requireCredits(db, 'org-1', 'image-generation', 1)).rejects.toBeInstanceOf(InsufficientCreditsError);
  });

  it('never consults the balance for quota or free features, or a zero estimate', async () => {
    const db = fakeDb({ balances: { 'org-1': 0 } });
    await requireCredits(db, 'org-1', 'prompt-tracking', 50);
    await requireCredits(db, 'org-1', 'social-listening', 50);
    await requireCredits(db, 'org-1', 'agent-chat', 0);
    expect(db.calls).toEqual([]);
  });

  it('lets work through when the balance cannot be read (availability, not billing)', async () => {
    await expect(requireCredits(fakeDb({ balances: {} }), 'org-1', 'agent-chat', 10)).resolves.toBeUndefined();
    await expect(requireCredits(fakeDb({ balances: { 'org-1': null } }), 'org-1', 'agent-chat', 10)).resolves.toBeUndefined();
  });
});

describe('isInsufficientCredits', () => {
  it('recognises the typed error, a plain object with the code, and the Postgres message', () => {
    expect(isInsufficientCredits(new InsufficientCreditsError(1, 0, 'o'))).toBe(true);
    expect(isInsufficientCredits({ code: 'INSUFFICIENT_CREDITS' })).toBe(true);
    expect(isInsufficientCredits(new Error('INSUFFICIENT_CREDITS: need 10, have 2'))).toBe(true);
    expect(isInsufficientCredits(new Error('network down'))).toBe(false);
    expect(isInsufficientCredits(null)).toBe(false);
  });
});

describe('getCreditStatus / isBillable', () => {
  it('maps the RPC row to numbers', async () => {
    const status = await getCreditStatus(fakeDb({ balances: { 'org-1': 250 } }), 'org-1');
    expect(status).toEqual({ granted: 1000, used: 750, held: 0, available: 250, monthlyCredits: 1000, pctUsed: 0, hasGrants: true });
  });

  it('bills credit features only', () => {
    expect(isBillable('agent-run')).toBe(true);
    expect(isBillable('prompt-tracking')).toBe(false);
    expect(isBillable('social-listening')).toBe(false);
  });
});

describe('chargeRunUsage', () => {
  it('sends the run, org and workspace and maps the result', async () => {
    const db = fakeDb({ rpc: { charge_run_usage: { data: [{ charged: 12, run_total: 40, available: 960, has_grants: true }], error: null } } });
    const res = await chargeRunUsage(db, { runId: 'run-1', organizationId: 'org-1', workspaceId: 'ws-1' });
    expect(res).toEqual({ charged: 12, runTotal: 40, available: 960, hasGrants: true });
    expect(db.calls[0]).toEqual({ fn: 'charge_run_usage', args: { p_run_id: 'run-1', p_org_id: 'org-1', p_workspace_id: 'ws-1' } });
  });

  it('returns null on an RPC error so the run continues and the next turn catches up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = fakeDb({ rpc: { charge_run_usage: { data: null, error: { message: 'boom' } } } });
    expect(await chargeRunUsage(db, { runId: 'run-1', organizationId: 'org-1' })).toBeNull();
  });
});
