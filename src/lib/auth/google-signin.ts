/**
 * Google sign-in on the app's own domain (Supabase's provider would show its own host on the consent
 * screen), with the OAuth state bound to the browser against login CSRF: a signed, HttpOnly,
 * 10-minute cookie holds the state and PKCE verifier, and the callback redeems a code only when the
 * echoed state matches it. The cookie is cleared either way. docs/platform/authentication.md.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SIGNIN_STATE_TTL_MS = 10 * 60 * 1000;

/** `__Host-` pins the cookie to this exact host (no Domain, Secure, Path=/), so a subdomain cannot plant one. */
export function signinStateCookieName(secure: boolean): string {
  return secure ? '__Host-orchly_google_signin' : 'orchly_google_signin';
}

export interface SigninState {
  /** Sent to Google as `state`, echoed back on the callback. */
  state: string;
  /** PKCE code_verifier, kept server-side (in the signed cookie) until the code is redeemed. */
  verifier: string;
  /** Sent to Google as code_challenge (S256). */
  challenge: string;
  /** The cookie value that binds the two to this browser. */
  cookie: string;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

/** The HMAC key, derived so the raw client secret is never used as a MAC key directly. */
export function signinStateKey(clientSecret: string): Buffer {
  return createHash('sha256').update(`orchly/google-signin-state/v1:${clientSecret}`).digest();
}

function mac(key: Buffer, payload: string): string {
  return b64url(createHmac('sha256', key).update(payload).digest());
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function createSigninState(key: Buffer, now = Date.now()): SigninState {
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const payload = b64url(Buffer.from(JSON.stringify({ s: state, v: verifier, e: now + SIGNIN_STATE_TTL_MS })));
  return { state, verifier, challenge, cookie: `${payload}.${mac(key, payload)}` };
}

export type SigninStateCheck =
  | { ok: true; verifier: string }
  | { ok: false; reason: 'missing' | 'bad_signature' | 'expired' | 'mismatch' };

/** Whether `state` from the callback is the one this browser's cookie was issued for. */
export function verifySigninState(
  key: Buffer,
  cookie: string | null | undefined,
  state: string | null | undefined,
  now = Date.now(),
): SigninStateCheck {
  if (!cookie || !state) return { ok: false, reason: 'missing' };
  const dot = cookie.lastIndexOf('.');
  if (dot <= 0) return { ok: false, reason: 'bad_signature' };
  const payload = cookie.slice(0, dot);
  if (!safeEqual(cookie.slice(dot + 1), mac(key, payload))) return { ok: false, reason: 'bad_signature' };
  let data: { s?: unknown; v?: unknown; e?: unknown };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'bad_signature' };
  }
  if (typeof data.e !== 'number' || data.e <= now) return { ok: false, reason: 'expired' };
  if (typeof data.s !== 'string' || typeof data.v !== 'string' || !safeEqual(data.s, state)) return { ok: false, reason: 'mismatch' };
  return { ok: true, verifier: data.v };
}
