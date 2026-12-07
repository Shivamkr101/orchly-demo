import { afterEach, describe, expect, it, vi } from 'vitest';

const getUser = vi.fn();
vi.mock('@/lib/supabase/api-auth', () => ({ createAdminClient: () => ({ auth: { getUser } }) }));

import { authenticate } from '../auth';
import { ApiError } from '../errors';

const jwt = (n: number) => `eyJ${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, n })).toString('base64url')}.e30.sig${n}`;

describe('authenticate when the auth service misbehaves', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    getUser.mockReset();
  });

  it('answers 503, not 401, when the auth service cannot be reached', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://auth.example');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')));
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'fetch failed', status: undefined } });
    const err = await authenticate(jwt(1)).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(503);
    expect(err.headers?.['Retry-After']).toBeDefined();
  });

  it('still answers 401 for a token the auth service refuses', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://auth.example');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'invalid JWT', status: 403 } });
    const err = await authenticate(jwt(2)).catch((e) => e);
    expect(err.status).toBe(401);
  });

  it('accepts a session token when userinfo refuses it', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://auth.example');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    await expect(authenticate(jwt(3))).resolves.toMatchObject({ type: 'user', userId: 'u1' });
  });
});
