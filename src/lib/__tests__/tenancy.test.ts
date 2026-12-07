import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, type FakeQuery } from './fake-supabase';

/*
 * Tenancy: every way a request is tied to a workspace refuses a non-member and admits a member.
 *
 *   resolveWorkspace / resolveWorkspaceById   lib/gsc/dashboard (the dashboard routes), over the real
 *                                             getWorkspaceContext with Redis off
 *   route()                                   lib/route (app routes), over the same getWorkspaceContext
 *   resolveWorkspaceAccess                    auth/workspace-access (chat, runs)
 *   authenticate / authorizeWorkspace         lib/api/auth (public API and MCP: keys and OAuth users)
 *
 * The chat turn's own check on a client-supplied session id is in chat-turn-tenancy.test.ts.
 */

const WS_A = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';

// Two tenants. alice is a member of A only; bob of B only.
const WORKSPACES = [
  { id: WS_A, slug: 'acme', organization_id: 'org-a', members: [{ user_id: 'alice', role: 'admin' }] },
  { id: WS_B, slug: 'bolt', organization_id: 'org-b', members: [{ user_id: 'bob', role: 'member' }] },
];

/* Rows as PostgREST returns them, with the embedded membership filtered to the requested user. */
function resolveRows(q: FakeQuery): { data: unknown } {
  if (q.table === 'workspaces') {
    const ws = WORKSPACES.find((w) => (q.filters.id ? w.id === q.filters.id : true) && (q.filters.slug ? w.slug === q.filters.slug : true)
      && (q.filters.organization_id ? w.organization_id === q.filters.organization_id : true));
    if (!ws) return { data: null };
    const uid = q.filters['workspace_members.user_id'];
    const members = ws.members.filter((m) => m.user_id === uid);
    return {
      data: {
        id: ws.id, slug: ws.slug, organization_id: ws.organization_id, workspace_members: members,
        workspace_brands: [], ai_topics: [], gsc_site_configs: [], bing_site_configs: [], connections: [],
      },
    };
  }
  if (q.table === 'workspace_members') {
    const ws = WORKSPACES.find((w) => w.id === q.filters.workspace_id);
    const m = ws?.members.find((mm) => mm.user_id === q.filters.user_id);
    if (!ws || !m) return { data: null };
    return { data: { workspace_id: ws.id, workspaces: { organization_id: ws.organization_id } } };
  }
  if (q.table === 'api_keys') {
    const key = API_KEYS[q.filters.key_hash as string];
    return { data: key ?? null };
  }
  return { data: null };
}

const API_KEYS: Record<string, unknown> = {};
// No auth server: lookupUserId skips the OAuth userinfo fetch and asks the (fake) admin client.
vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
let signedIn: string | null = 'alice';
const db = fakeSupabase(resolveRows);

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getClaims: async () => ({ data: signedIn ? { claims: { sub: signedIn } } : null }),
      getUser: async () => ({ data: { user: null } }),
    },
  }),
}));
vi.mock('@/lib/supabase/lazy-admin', () => ({ getSupabaseAdmin: () => db.client }));
vi.mock('@/lib/cache/redis-cache', () => ({
  getRedis: () => null,
  runAfter: (p: Promise<unknown>) => { void p; },
  withCache: async (_k: string, _t: number, fn: () => unknown) => fn(),
  invalidate: async () => {},
}));
vi.mock('@/lib/supabase/api-auth', () => ({
  createAuthenticatedClient: async () =>
    signedIn ? { client: db.client, user: { id: signedIn }, error: null } : { client: null, user: null, error: 'No valid session found' },
  createStrictlyAuthenticatedClient: async () => ({ client: null, user: null, error: 'unused' }),
  createAdminClient: () => ({
    ...db.client,
    auth: {
      getUser: async (token: string) => ({ data: { user: token === OAUTH_TOKEN_ALICE ? { id: 'alice' } : null }, error: null }),
    },
  }),
}));

const { resolveWorkspace, resolveWorkspaceById, resolveWorkspaceBySlug } = await import('@/lib/gsc/dashboard');
const { __resetWorkspaceContextForTests } = await import('@/lib/workspace-context');
const { route } = await import('@/lib/route');
const { NextRequest } = await import('next/server');
const { resolveWorkspaceAccess, invalidateWorkspaceAccess } = await import('@/lib/auth/workspace-access');
const { authenticate, authorizeWorkspace } = await import('@/lib/api/auth');
const { hashApiKey } = await import('@/lib/api/keys');

// A JWT-shaped token (header.payload.sig) with no exp, which only the fake auth server recognises.
const OAUTH_TOKEN_ALICE = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'alice' })).toString('base64url')}.sig`;
const request = (qs: string) => ({ nextUrl: new URL(`http://localhost/api/x?${qs}`) }) as never;

beforeEach(() => {
  signedIn = 'alice';
  db.queries.length = 0;
  __resetWorkspaceContextForTests();
  invalidateWorkspaceAccess('alice', WS_A);
  invalidateWorkspaceAccess('alice', WS_B);
});

describe('resolveWorkspace / resolveWorkspaceById (dashboard routes)', () => {
  it('admits a member and returns their own workspace id', async () => {
    const res = await resolveWorkspace(request('workspace=acme'));
    expect(res).toMatchObject({ workspaceId: WS_A, userId: 'alice' });
    const byId = await resolveWorkspaceById(WS_A);
    expect(byId).toMatchObject({ workspaceId: WS_A, userId: 'alice' });
  });

  it('answers 403 to a signed-in non-member, by slug and by id', async () => {
    expect(await resolveWorkspace(request('workspace=bolt'))).toEqual({ error: 'Access denied', status: 403 });
    expect(await resolveWorkspaceById(WS_B)).toEqual({ error: 'Access denied', status: 403 });
    expect(await resolveWorkspaceBySlug('bolt')).toEqual({ error: 'Access denied', status: 403 });
  });

  it('answers 404 to an unknown workspace and 401 when signed out', async () => {
    expect(await resolveWorkspaceById('00000000-0000-4000-8000-000000000000')).toEqual({ error: 'Workspace not found', status: 404 });
    signedIn = null;
    expect(await resolveWorkspace(request('workspace=acme'))).toEqual({ error: 'Unauthorized', status: 401 });
    expect(await resolveWorkspace(request(''))).toEqual({ error: 'Unauthorized', status: 401 });
  });

  it('asks Postgres for the membership of the signed-in user only', async () => {
    await resolveWorkspaceById(WS_B);
    const ws = db.queries.find((q) => q.table === 'workspaces');
    expect(ws?.filters).toMatchObject({ id: WS_B, 'workspace_members.user_id': 'alice' });
  });
});

describe('route() (app routes)', () => {
  const GET = route({}, async ({ workspaceId, userId }) => ({ workspaceId, userId }));
  const call = (qs: string) => GET(new NextRequest(`http://localhost/api/x?${qs}`), { params: Promise.resolve({}) });

  it('admits a member and hands the handler their own workspace id', async () => {
    const res = await call(`workspace_id=${WS_A}`);
    expect(await res.json()).toEqual({ workspaceId: WS_A, userId: 'alice' });
  });

  it('answers 403 to a non-member, by id or by slug', async () => {
    expect((await call(`workspace_id=${WS_B}`)).status).toBe(403);
    expect((await call('workspace=bolt')).status).toBe(403);
  });

  it('answers 401 when signed out and 400 without a workspace', async () => {
    expect((await call('')).status).toBe(400);
    signedIn = null;
    expect((await call(`workspace_id=${WS_A}`)).status).toBe(401);
    expect((await call('')).status).toBe(401);
  });
});

describe('resolveWorkspaceAccess (agent surfaces)', () => {
  const admin = db.client as unknown as SupabaseClient;

  it('admits a member with the org that pays for the work', async () => {
    expect(await resolveWorkspaceAccess(admin, 'alice', WS_A)).toEqual({
      ok: true, access: { workspaceId: WS_A, organizationId: 'org-a', slug: 'acme', role: 'admin' },
    });
  });

  it('refuses a non-member, never returning the other tenant\'s org', async () => {
    expect(await resolveWorkspaceAccess(admin, 'alice', WS_B)).toEqual({ ok: false, status: 403, error: 'Access denied' });
  });

  it('refuses an anonymous caller, an unknown workspace and a missing id', async () => {
    expect(await resolveWorkspaceAccess(admin, null, WS_A)).toMatchObject({ ok: false, status: 403 });
    expect(await resolveWorkspaceAccess(admin, 'alice', 'nope')).toMatchObject({ ok: false, status: 404 });
    expect(await resolveWorkspaceAccess(admin, 'alice', undefined)).toMatchObject({ ok: false, status: 400 });
  });

  it('caches grants only, so a refusal is re-checked every time', async () => {
    await resolveWorkspaceAccess(admin, 'alice', WS_B);
    await resolveWorkspaceAccess(admin, 'alice', WS_B);
    expect(db.queries.filter((q) => q.table === 'workspaces')).toHaveLength(2);

    db.queries.length = 0;
    await resolveWorkspaceAccess(admin, 'alice', WS_A);
    await resolveWorkspaceAccess(admin, 'alice', WS_A);
    expect(db.queries.filter((q) => q.table === 'workspaces')).toHaveLength(1);
  });
});

describe('public API and MCP (lib/api/auth)', () => {
  const statusOf = async (p: Promise<unknown>) => p.then(() => 200, (e: { status: number }) => e.status);

  it('rejects a missing credential, an unknown key and a revoked key with 401', async () => {
    expect(await statusOf(authenticate(null))).toBe(401);
    expect(await statusOf(authenticate('obk_live_unknownunknownunknownunknownun'))).toBe(401);
    const revoked = 'obk_live_revokedrevokedrevokedrevokedre';
    API_KEYS[hashApiKey(revoked)] = { id: 'k-rev', organization_id: 'org-a', workspace_ids: null, scopes: ['*'], expires_at: null, revoked_at: '2026-09-01T00:00:00Z' };
    expect(await statusOf(authenticate(revoked))).toBe(401);
    expect(await statusOf(authenticate('not-a-key-or-jwt'))).toBe(401);
  });

  it('rejects an expired key', async () => {
    const expired = 'obk_live_expiredexpiredexpiredexpiredex';
    API_KEYS[hashApiKey(expired)] = { id: 'k-exp', organization_id: 'org-a', workspace_ids: null, scopes: ['*'], expires_at: '2020-01-01T00:00:00Z', revoked_at: null };
    expect(await statusOf(authenticate(expired))).toBe(401);
  });

  it('lets a key act on its own organization\'s workspaces and not another\'s', async () => {
    const secret = 'obk_live_orgakeyorgakeyorgakeyorgakeyor';
    API_KEYS[hashApiKey(secret)] = { id: 'k-a', organization_id: 'org-a', workspace_ids: null, scopes: ['*'], expires_at: null, revoked_at: null };
    const principal = await authenticate(secret);
    expect(principal).toMatchObject({ type: 'api_key', organizationId: 'org-a' });
    expect(await authorizeWorkspace(principal, WS_A)).toEqual({ workspaceId: WS_A, organizationId: 'org-a' });
    await expect(authorizeWorkspace(principal, WS_B)).rejects.toMatchObject({ code: 'workspace_not_found', status: 404 });
  });

  it('honours a key\'s workspace allow-list inside its own organization', async () => {
    const principal = { type: 'api_key' as const, apiKeyId: 'k-list', organizationId: 'org-a', keyWorkspaceIds: ['33333333-3333-4333-8333-333333333333'], scopes: ['*'], userId: null };
    await expect(authorizeWorkspace(principal, WS_A)).rejects.toMatchObject({ code: 'workspace_not_found' });
  });

  it('lets an OAuth user act only where they are a member', async () => {
    const principal = await authenticate(OAUTH_TOKEN_ALICE);
    expect(principal).toMatchObject({ type: 'user', userId: 'alice' });
    expect(await authorizeWorkspace(principal, WS_A)).toEqual({ workspaceId: WS_A, organizationId: 'org-a' });
    await expect(authorizeWorkspace(principal, WS_B)).rejects.toMatchObject({ code: 'workspace_not_found', status: 404 });
  });

  it('rejects a missing or non-UUID workspace id before any lookup', async () => {
    const principal = { type: 'user' as const, userId: 'alice', scopes: ['*'] as ['*'], apiKeyId: null };
    await expect(authorizeWorkspace(principal, '')).rejects.toMatchObject({ code: 'workspace_required', status: 400 });
    await expect(authorizeWorkspace(principal, 'acme')).rejects.toMatchObject({ code: 'workspace_not_found' });
  });
});
