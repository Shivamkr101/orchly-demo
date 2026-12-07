import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const verifyOtp = vi.fn();
const exchangeCodeForSession = vi.fn();
vi.mock('@/lib/supabase/api-auth', () => ({
  createCookieClient: async () => ({ auth: { verifyOtp, exchangeCodeForSession } }),
}));

import { GET } from '../route';

const confirm = (query: string) => GET(new NextRequest(`https://orchly.test/auth/confirm?${query}`));
const location = (res: Response) => new URL(res.headers.get('location') ?? '').pathname;

describe('GET /auth/confirm', () => {
  afterEach(() => {
    verifyOtp.mockReset();
    exchangeCodeForSession.mockReset();
  });

  it('verifies a token_hash link from our own email templates', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    const res = await confirm('token_hash=abc&type=signup&next=/settings');
    expect(verifyOtp).toHaveBeenCalledWith({ type: 'signup', token_hash: 'abc' });
    expect(location(res)).toBe('/settings');
  });

  it("signs in from Supabase's default template, which hands back a code", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await confirm('code=xyz&next=/');
    expect(exchangeCodeForSession).toHaveBeenCalledWith('xyz');
    expect(location(res)).toBe('/');
  });

  it('sends a refused code back to sign-in', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: { message: 'code verifier missing' } });
    const res = await confirm('code=xyz');
    expect(location(res)).toBe('/signin');
    expect(res.headers.get('location')).toContain('error=verification_failed');
  });

  it('rejects a link with neither a token nor a code', async () => {
    const res = await confirm('next=/');
    expect(res.headers.get('location')).toContain('error=invalid_verification_link');
  });
});
