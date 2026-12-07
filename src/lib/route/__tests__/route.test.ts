import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { z } from 'zod';

const context = vi.fn();
const userId = vi.fn();
const authClient = vi.fn();
vi.mock('@/lib/workspace-context', () => ({
  getWorkspaceContext: (...a: unknown[]) => context(...a),
  authenticatedUserId: () => userId(),
}));
vi.mock('@/lib/supabase/api-auth', () => ({
  createAuthenticatedClient: () => authClient(),
  createStrictlyAuthenticatedClient: () => authClient(),
}));
vi.mock('@/lib/log', () => ({ log: { error: vi.fn() } }));
vi.mock('@/lib/supabase/lazy-admin', () => ({ getSupabaseAdmin: () => ({ service: true }) }));
vi.mock('@/lib/app-owner', () => ({ isAppOwner: (email?: string) => email === 'owner@example.com' }));

import { route, RouteError } from '../index';
import { OpError } from '@/lib/ops/types';

const ws = { userId: 'u', workspaceId: 'w', role: 'editor', admin: { db: true } };
const noParams = { params: Promise.resolve({}) };

function req(path: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(`http://localhost${path}`, {
    method: init?.method ?? 'GET',
    headers: init?.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

beforeEach(() => {
  context.mockReset().mockResolvedValue(ws);
  userId.mockReset().mockResolvedValue('u');
  authClient.mockReset().mockResolvedValue({ client: { rls: true }, user: { id: 'u', email: 'someone@example.com' } });
});

describe('route', () => {
  it('resolves the workspace from the query and hands the handler the verified id', async () => {
    const GET = route({ query: z.object({ days: z.coerce.number().default(28) }), cache: true },
      async ({ query, workspaceId, db }) => ({ days: query.days, workspaceId, db }));
    const res = await GET(req('/api/x?workspace_id=w&days=7'), noParams);
    expect(context).toHaveBeenCalledWith({ id: 'w', slug: null });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('private');
    expect(res.headers.get('Server-Timing')).toContain('total');
    expect(await res.json()).toEqual({ days: 7, workspaceId: 'w', db: { db: true } });
  });

  it('finds the workspace in the path, then the query, then a JSON body', async () => {
    const POST = route({ body: z.object({ name: z.string() }) }, async ({ body }) => body);
    await POST(req('/api/x', { method: 'POST', body: { workspaceSlug: 'acme', name: 'n' } }), noParams);
    expect(context).toHaveBeenLastCalledWith({ id: null, slug: 'acme' });

    const GET = route({}, async () => 'ok');
    await GET(req('/api/x?workspace=acme'), { params: Promise.resolve({ workspaceId: 'w2' }) });
    expect(context).toHaveBeenLastCalledWith({ id: 'w2', slug: 'acme' });

    const id = '0b5c7a3e-2f4d-4c1a-9e8b-1234567890ab';
    await GET(req(`/api/x?workspace=${id}`), noParams);
    expect(context).toHaveBeenLastCalledWith({ id, slug: null });
  });

  it('answers 401 before 400 when nothing names a workspace', async () => {
    const GET = route({}, async () => 'ok');
    userId.mockResolvedValueOnce(null);
    expect((await GET(req('/api/x'), noParams)).status).toBe(401);
    const res = await GET(req('/api/x'), noParams);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'workspace_id is required', code: 'workspace_required' });
  });

  it('answers 403 alike for a missing workspace and a forbidden one, and checks the admin role', async () => {
    const GET = route({}, async () => 'ok');
    for (const status of [403, 404]) {
      context.mockResolvedValueOnce({ error: 'x', status });
      const res = await GET(req('/api/x?workspace_id=w'), noParams);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Forbidden', code: 'forbidden' });
    }
    const ADMIN = route({ access: 'admin' }, async () => 'ok');
    expect((await ADMIN(req('/api/x?workspace_id=w'), noParams)).status).toBe(403);
  });

  it('rejects bad input with 400 naming the field', async () => {
    const POST = route({ body: z.object({ count: z.number() }) }, async () => 'ok');
    const res = await POST(req('/api/x?workspace_id=w', { method: 'POST', body: { count: 'x' } }), noParams);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^count: /);

    const broken = new NextRequest('http://localhost/api/x?workspace_id=w', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
    });
    expect((await POST(broken, noParams)).status).toBe(400);
  });

  it('maps thrown refusals and hides unexpected errors', async () => {
    const at = (fn: () => never) => route({ access: 'public' }, async () => fn())(req('/api/x'), noParams);

    let res = await at(() => { throw new RouteError(404, 'Prompt not found'); });
    expect([res.status, await res.json()]).toEqual([404, { error: 'Prompt not found', code: 'not_found' }]);

    res = await at(() => { throw new OpError('conflict', 'Already exists'); });
    expect([res.status, await res.json()]).toEqual([409, { error: 'Already exists', code: 'conflict' }]);

    res = await at(() => { throw new Error('connection string leaked'); });
    expect([res.status, await res.json()]).toEqual([500, { error: 'Something went wrong', code: 'internal' }]);

    // A schema failing inside the handler is a server fault, not the caller's.
    res = await at(() => { z.object({ a: z.string() }).parse({}); throw new Error('unreachable'); });
    expect(res.status).toBe(500);
  });

  it('gives user routes the caller\'s own client, and passes Responses and empty results through', async () => {
    const GET = route({ access: 'user' }, async ({ userId: id, db }) => ({ id, db }));
    expect(await (await GET(req('/api/x'), noParams)).json()).toEqual({ id: 'u', db: { rls: true } });
    authClient.mockResolvedValueOnce({ client: null, user: null });
    expect((await GET(req('/api/x'), noParams)).status).toBe(401);

    const DELETE = route({ access: 'user' }, async () => undefined);
    expect((await DELETE(req('/api/x', { method: 'DELETE' }), noParams)).status).toBe(204);

    const RAW = route({ access: 'public', status: 201 }, async () => new Response('csv', { status: 202 }));
    const raw = await RAW(req('/api/x'), noParams);
    expect([raw.status, await raw.text()]).toEqual([202, 'csv']);
  });

  it('lets only operators through owner routes, with the service client', async () => {
    const GET = route({ access: 'owner' }, async ({ userId, db }) => ({ userId, db }));
    expect((await GET(req('/api/admin/x'), noParams)).status).toBe(403);
    authClient.mockResolvedValueOnce({ client: { rls: true }, user: { id: 'o', email: 'owner@example.com' } });
    expect(await (await GET(req('/api/admin/x'), noParams)).json()).toEqual({ userId: 'o', db: { service: true } });
    authClient.mockResolvedValueOnce({ client: null, user: null });
    expect((await GET(req('/api/admin/x'), noParams)).status).toBe(401);
  });
});
