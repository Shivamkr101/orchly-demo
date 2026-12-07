import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  createSigninState, SIGNIN_STATE_TTL_MS, signinStateCookieName, signinStateKey, verifySigninState,
} from '../google-signin';
import { googleSigninClient } from '../google-signin-client';

const key = signinStateKey('client-secret');
const now = 1_800_000_000_000;

describe('signin state', () => {
  it('round-trips and yields the PKCE verifier', () => {
    const s = createSigninState(key, now);
    const check = verifySigninState(key, s.cookie, s.state, now + 1000);
    expect(check).toEqual({ ok: true, verifier: s.verifier });
    expect(s.challenge).toBe(createHash('sha256').update(s.verifier).digest('base64url'));
  });

  it('refuses a state that is not this browser\'s', () => {
    const mine = createSigninState(key, now);
    const attacker = createSigninState(key, now);
    expect(verifySigninState(key, mine.cookie, attacker.state, now)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('refuses a missing cookie or state', () => {
    const s = createSigninState(key, now);
    expect(verifySigninState(key, null, s.state, now).ok).toBe(false);
    expect(verifySigninState(key, s.cookie, '', now).ok).toBe(false);
  });

  it('refuses an expired cookie', () => {
    const s = createSigninState(key, now);
    expect(verifySigninState(key, s.cookie, s.state, now + SIGNIN_STATE_TTL_MS + 1)).toEqual({ ok: false, reason: 'expired' });
  });

  it('refuses a tampered or foreign-key cookie', () => {
    const s = createSigninState(key, now);
    const [payload, sig] = s.cookie.split('.');
    const forged = Buffer.from(JSON.stringify({ s: 'x', v: 'y', e: now + 1e9 })).toString('base64url');
    expect(verifySigninState(key, `${forged}.${sig}`, 'x', now).ok).toBe(false);
    expect(verifySigninState(signinStateKey('other'), s.cookie, s.state, now)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifySigninState(key, payload, s.state, now).ok).toBe(false);
  });

  it('names the cookie with the __Host- prefix on https', () => {
    expect(signinStateCookieName(true)).toBe('__Host-orchly_google_signin');
    expect(signinStateCookieName(false)).toBe('orchly_google_signin');
  });
});

describe('googleSigninClient', () => {
  it('prefers the dedicated pair, and never mixes pairs', () => {
    expect(googleSigninClient({ GOOGLE_SIGNIN_CLIENT_ID: 'a', GOOGLE_SIGNIN_CLIENT_SECRET: 'b', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 'd' })).toEqual({ clientId: 'a', clientSecret: 'b' });
    expect(googleSigninClient({ GOOGLE_SIGNIN_CLIENT_ID: 'a', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 'd' })).toEqual({ clientId: 'c', clientSecret: 'd' });
    expect(googleSigninClient({ GOOGLE_CLIENT_ID: 'c' })).toBeNull();
  });
});
