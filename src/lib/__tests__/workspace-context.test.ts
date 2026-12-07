import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeRedis } from '../cache/__tests__/fake-redis';
import type { Db } from '../supabase/db';

// Plans and credits apply only on Orchly Cloud, so these run as Cloud whichever tree they are in.
vi.mock('@/lib/edition', async (original) => ({ ...(await original<typeof import('@/lib/edition')>()), EDITION: 'cloud', isCloud: true }));

const redis = fakeRedis();
let signedIn: string | null = 'user-1';
/** Extra access-token claims, as the custom access token hook would add them. */
let tokenClaims: Record<string, unknown> = {};

/*
 * Supabase double. `workspaces` rows are matched on the ref column; the embedded membership is
 * filtered to the requested user exactly as PostgREST's embedded filter does.
 */
const WS = {
  id: 'ws-1', slug: 'acme', organization_id: 'org-1',
  members: [{ user_id: 'user-1', role: 'admin' }],
  workspace_brands: [
    { id: 'b-comp', canonical_name: 'Rival', primary_domain: 'rival.com', kind: 'competitor' },
    { id: 'b-own', canonical_name: 'Acme', primary_domain: 'acme.com', kind: 'own' },
  ],
  ai_topics: [{ id: 't-1', name: 'CRM' }],
  gsc_site_configs: [{ site_url: 'sc-domain:acme.com' }],
  bing_site_configs: [],
  connections: [{ config: { property_id: 123 } }],
};
const dbCalls: string[] = [];
const rpcCalls: string[] = [];

function admin() {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let select = '';
      const q: any = {
        select(s: string) { select = s; return q; },
        eq(col: string, v: unknown) { filters[col] = v; return q; },
        in() { return q; },
        order() { return q; },
        limit() { return q; },
        async maybeSingle() {
          dbCalls.push(`${table}:${select.includes('workspace_brands') ? 'full' : 'membership'}`);
          const match = (filters.id && filters.id === WS.id) || (filters.slug && filters.slug === WS.slug);
          if (!match) return { data: null, error: null };
          const members = WS.members.filter((m) => m.user_id === filters['workspace_members.user_id']);
          const row: any = { id: WS.id, workspace_members: members };
          if (select.includes('workspace_brands')) Object.assign(row, WS, { workspace_members: members });
          return { data: row, error: null };
        },
      };
      return q;
    },
    async rpc(name: string) {
      rpcCalls.push(name);
      return { data: [{ plan_name: 'Pro' }], error: null };
    },
  };
}
const adminClient = admin();

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => { throw new Error('outside a request scope'); } }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getClaims: async () => ({ data: signedIn ? { claims: { sub: signedIn, ...tokenClaims } } : null }),
      getUser: async () => ({ data: { user: null } }),
    },
  }),
}));
vi.mock('@/lib/supabase/lazy-admin', () => ({ getSupabaseAdmin: () => adminClient }));
vi.mock('@/lib/cache/redis-cache', () => ({
  getRedis: () => redis,
  runAfter: (p: Promise<unknown>) => { void p; },
}));

const ctxMod = await import('../workspace-context');
const { getWorkspaceContext, invalidateWorkspaceContext, invalidateMembership, __resetWorkspaceContextForTests } = ctxMod;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  redis.kv.clear();
  redis.calls.length = 0;
  dbCalls.length = 0;
  rpcCalls.length = 0;
  signedIn = 'user-1';
  tokenClaims = {};
  __resetWorkspaceContextForTests();
});

describe('getWorkspaceContext', () => {
  it('loads everything on a miss with one embedded query and one plan RPC', async () => {
    const ctx = await getWorkspaceContext({ id: 'ws-1' });
    if ('error' in ctx) throw new Error(ctx.error);
    expect(ctx).toMatchObject({
      userId: 'user-1', workspaceId: 'ws-1', slug: 'acme', organizationId: 'org-1', role: 'admin', planName: 'Pro',
      ownBrand: { brand_id: 'b-own', name: 'Acme', domain: 'acme.com' },
      topics: [{ id: 't-1', name: 'CRM' }],
      gscSiteUrl: 'sc-domain:acme.com', gaPropertyId: '123', bingSiteUrl: null,
    });
    expect(ctx.trackedBrands.map((b) => b.brand_id)).toEqual(['b-own', 'b-comp']);
    expect(ctx.admin).toBe(adminClient);
    expect(dbCalls).toEqual(['workspaces:full']);
    expect(rpcCalls).toEqual(['get_organization_subscription_data']);
  });

  it('serves a warm lookup from Redis with no Postgres query', async () => {
    await getWorkspaceContext({ id: 'ws-1' });
    await flush();
    __resetWorkspaceContextForTests(); // a different instance: only Redis is warm
    dbCalls.length = 0;
    rpcCalls.length = 0;
    redis.calls.length = 0;

    const ctx = await getWorkspaceContext({ id: 'ws-1' });
    expect('error' in ctx).toBe(false);
    expect(dbCalls).toEqual([]);
    expect(rpcCalls).toEqual([]);
    // Membership + version + body, issued together (one pipelined round trip).
    expect(redis.calls.sort()).toEqual(['hget', 'mget']);
  });

  it('also serves a warm slug lookup without Postgres', async () => {
    await getWorkspaceContext({ slug: 'acme' });
    await flush();
    dbCalls.length = 0;
    const ctx = await getWorkspaceContext({ slug: 'acme' });
    expect('error' in ctx && ctx.error).toBe(false);
    expect(dbCalls).toEqual([]);
  });

  it('shares one resolution between concurrent identical lookups', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => getWorkspaceContext({ id: 'ws-1' })));
    expect(all.every((c) => !('error' in c))).toBe(true);
    expect(dbCalls).toEqual(['workspaces:full']);
  });

  it('proves only membership for a new member of a workspace whose body is cached', async () => {
    WS.members.push({ user_id: 'user-2', role: 'member' });
    try {
      await getWorkspaceContext({ id: 'ws-1' });
      await flush();
      dbCalls.length = 0;
      rpcCalls.length = 0;
      signedIn = 'user-2';
      const ctx = await getWorkspaceContext({ id: 'ws-1' });
      if ('error' in ctx) throw new Error(ctx.error);
      expect(ctx.role).toBe('member');
      expect(dbCalls).toEqual(['workspaces:membership']);
      expect(rpcCalls).toEqual([]);
    } finally {
      WS.members.pop();
    }
  });

  it('rebuilds the body after invalidateWorkspaceContext', async () => {
    await getWorkspaceContext({ id: 'ws-1' });
    await flush();
    dbCalls.length = 0;
    await invalidateWorkspaceContext('ws-1');
    await getWorkspaceContext({ id: 'ws-1' });
    expect(dbCalls).toEqual(['workspaces:full']);
  });

  it('re-proves membership after invalidateMembership', async () => {
    await getWorkspaceContext({ id: 'ws-1' });
    await flush();
    await invalidateMembership('user-1', 'ws-1');
    dbCalls.length = 0;
    await getWorkspaceContext({ id: 'ws-1' });
    expect(dbCalls).toEqual(['workspaces:membership']);
  });

  it('answers 403 to a non-member and caches nothing for them', async () => {
    signedIn = 'stranger';
    const ctx = await getWorkspaceContext({ id: 'ws-1' });
    expect(ctx).toEqual({ error: 'Access denied', status: 403 });
    await flush();
    expect(redis.kv.has('wsm:stranger')).toBe(false);
  });

  it('answers 404 to an unknown workspace', async () => {
    expect(await getWorkspaceContext({ slug: 'nope' })).toEqual({ error: 'Workspace not found', status: 404 });
  });

  it('answers 401 when signed out and 400 without a ref', async () => {
    expect(await getWorkspaceContext({})).toEqual({ error: 'Workspace required', status: 400 });
    signedIn = null;
    expect(await getWorkspaceContext({ id: 'ws-1' })).toEqual({ error: 'Unauthorized', status: 401 });
  });
});

describe('membership from the access token', () => {
  const nowSeconds = () => Math.floor(Date.now() / 1000);

  /** Warm the body as user-1, then act as user-2, who has no cached membership. */
  async function asNewUserWithWarmBody() {
    await getWorkspaceContext({ id: 'ws-1' });
    await flush();
    dbCalls.length = 0;
    rpcCalls.length = 0;
    signedIn = 'user-2';
  }

  it('skips the membership query when the token lists the workspace', async () => {
    await asNewUserWithWarmBody();
    tokenClaims = { iat: nowSeconds(), workspace_ids: ['ws-1'], workspace_admin_ids: [] };
    const ctx = await getWorkspaceContext({ id: 'ws-1' });
    if ('error' in ctx) throw new Error(ctx.error);
    expect(ctx.role).toBe('editor');
    expect(dbCalls).toEqual([]);
  });

  it('takes the admin role from workspace_admin_ids', async () => {
    await asNewUserWithWarmBody();
    tokenClaims = { iat: nowSeconds(), workspace_ids: ['ws-1'], workspace_admin_ids: ['ws-1'] };
    const ctx = await getWorkspaceContext({ id: 'ws-1' });
    if ('error' in ctx) throw new Error(ctx.error);
    expect(ctx.role).toBe('admin');
  });

  it('falls back to Postgres when the workspace is not in the token, and never denies from it', async () => {
    WS.members.push({ user_id: 'user-2', role: 'editor' });
    try {
      await asNewUserWithWarmBody();
      tokenClaims = { iat: nowSeconds(), workspace_ids: ['ws-other'] };
      const ctx = await getWorkspaceContext({ id: 'ws-1' });
      if ('error' in ctx) throw new Error(ctx.error);
      expect(ctx.role).toBe('editor');
      expect(dbCalls).toEqual(['workspaces:membership']);
    } finally {
      WS.members.pop();
    }
  });

  it('ignores a token issued before the membership was revoked', async () => {
    await asNewUserWithWarmBody();
    tokenClaims = { iat: nowSeconds() - 60, workspace_ids: ['ws-1'] };
    await invalidateMembership('user-2');
    const ctx = await getWorkspaceContext({ id: 'ws-1' });
    expect(ctx).toEqual({ error: 'Access denied', status: 403 });
    expect(dbCalls).toEqual(['workspaces:membership']);
  });

  it('ignores the token when the revocation stamp cannot be read', async () => {
    await asNewUserWithWarmBody();
    tokenClaims = { iat: nowSeconds(), workspace_ids: ['ws-1'] };
    const mget = redis.mget;
    redis.mget = async () => { throw new Error('redis down'); };
    try {
      const ctx = await getWorkspaceContext({ id: 'ws-1' });
      expect(ctx).toEqual({ error: 'Access denied', status: 403 });
    } finally {
      redis.mget = mget;
    }
  });
});

describe('resolver wrappers', () => {
  it('workspaceCanAccess reads the plan from a resolved context without a lookup', async () => {
    const { workspaceCanAccess } = await import('../entitlements/server');
    await getWorkspaceContext({ id: 'ws-1' });
    rpcCalls.length = 0;
    const res = await workspaceCanAccess(adminClient as unknown as Db, 'ws-1', 'shopping');
    expect(res.planName).toBe('Pro');
    expect(rpcCalls).toEqual([]);
  });
});
