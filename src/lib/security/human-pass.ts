/**
 * The human pass: a cookie proving this user solved a Turnstile challenge recently, since tokens are
 * single-use and challenging every chat message is too much. It names its user, so one solve cannot
 * serve a farm of accounts, and is HMAC-signed with a key derived from the Turnstile secret, so
 * rotating that secret revokes every pass.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const HUMAN_PASS_TTL_MS = 30 * 60 * 1000;

/** `__Host-` pins the cookie to this exact host (no Domain, Secure, Path=/), so a subdomain cannot plant one. */
export function humanPassCookieName(secure: boolean): string {
  return secure ? '__Host-orchly_human' : 'orchly_human';
}

export function humanPassKey(turnstileSecret: string): Buffer {
  return createHmac('sha256', turnstileSecret).update('orchly human pass v1').digest();
}

const b64url = (b: Buffer) => b.toString('base64url');
const mac = (key: Buffer, payload: string) => b64url(createHmac('sha256', key).update(payload).digest());

/** `<userId>.<expiresAtMs>.<mac>`. User ids are UUIDs, so they hold no dots. */
export function issueHumanPass(key: Buffer, userId: string, now = Date.now()): string {
  const payload = `${userId}.${now + HUMAN_PASS_TTL_MS}`;
  return `${payload}.${mac(key, payload)}`;
}

export function verifyHumanPass(key: Buffer, pass: string | null | undefined, userId: string, now = Date.now()): boolean {
  if (!pass) return false;
  const [passUser, expires, signature, ...rest] = pass.split('.');
  if (rest.length || !passUser || !expires || !signature) return false;
  const expected = Buffer.from(mac(key, `${passUser}.${expires}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  return passUser === userId && Number(expires) > now;
}
