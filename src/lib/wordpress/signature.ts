/**
 * Request signing between Orchly and the WordPress plugin. The key never travels: each request
 * carries a timestamp, a single-use nonce and an HMAC-SHA256 over method, route, query and body, so a
 * captured request can be neither replayed (nonce, 5 minute window) nor altered. The PHP side,
 * `wordpress-plugin/src/Support/Signature.php`, must produce identical strings; the tests pin a
 * shared vector.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

const SIGNATURE_VERSION = 'v1';
export const SIGNATURE_MAX_SKEW_SECONDS = 300;

const HEADER_TIMESTAMP = 'X-Orchly-Timestamp';
const HEADER_NONCE = 'X-Orchly-Nonce';
const HEADER_SIGNATURE = 'X-Orchly-Signature';
export const HEADER_KEY_ID = 'X-Orchly-Key-Id';

type Query = Record<string, string | number | undefined | null> | URLSearchParams | undefined;

/** A public identifier for a key, so a request can say which connection signed it without the key. */
export function keyId(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** RFC 3986 encoding, identical to PHP's rawurlencode. */
function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * The route (`/orchly/v2/content/resolve` toward WordPress, the URL path toward Orchly), then `?`
 * and the query pairs as `rfc3986(name)=rfc3986(value)`, sorted as strings and joined with `&`.
 * Sorting the encoded ASCII form gives the same order in JavaScript and PHP. `rest_route` and empty
 * values are excluded; no `?` when nothing is left.
 */
export function canonicalPath(path: string, query?: Query): string {
  const pairs: string[] = [];
  const entries = query instanceof URLSearchParams ? [...query.entries()] : Object.entries(query ?? {});
  for (const [name, value] of entries) {
    if (name === 'rest_route' || value === undefined || value === null || value === '') continue;
    pairs.push(`${rfc3986(name)}=${rfc3986(String(value))}`);
  }
  pairs.sort();
  return pairs.length ? `${path}?${pairs.join('&')}` : path;
}

export interface SignatureParts {
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  query?: Query;
  body?: string;
}

/**
 * timestamp \n nonce \n METHOD \n canonical path \n sha256(body) hex; the signature is
 * "v1=" + hex(HMAC-SHA256(key, this)).
 */
function stringToSign(p: SignatureParts): string {
  const bodyHash = createHash('sha256').update(p.body ?? '').digest('hex');
  return [p.timestamp, p.nonce, p.method.toUpperCase(), canonicalPath(p.path, p.query), bodyHash].join('\n');
}

export function sign(key: string, p: SignatureParts): string {
  return `${SIGNATURE_VERSION}=${createHmac('sha256', key).update(stringToSign(p)).digest('hex')}`;
}

/** Headers for a signed request. `withKeyId` for requests to Orchly, which must find the key first. */
export function signedHeaders(
  key: string,
  request: { method: string; path: string; query?: Query; body?: string },
  opts: { withKeyId?: boolean; now?: number } = {},
): Record<string, string> {
  const timestamp = String(Math.floor((opts.now ?? Date.now()) / 1000));
  const nonce = randomBytes(16).toString('hex');
  return {
    [HEADER_TIMESTAMP]: timestamp,
    [HEADER_NONCE]: nonce,
    [HEADER_SIGNATURE]: sign(key, { timestamp, nonce, ...request }),
    ...(opts.withKeyId ? { [HEADER_KEY_ID]: keyId(key) } : {}),
  };
}

export type VerifyResult = { ok: true; nonce: string } | { ok: false; reason: 'missing' | 'expired' | 'invalid' };

/**
 * Check a signed request. Replay protection needs the caller to remember `nonce` for the skew window
 * and refuse it a second time; this function has no storage of its own.
 */
export function verifySignature(
  key: string,
  headers: { get(name: string): string | null },
  request: { method: string; path: string; query?: Query; body?: string },
  now = Date.now(),
): VerifyResult {
  const timestamp = headers.get(HEADER_TIMESTAMP);
  const nonce = headers.get(HEADER_NONCE);
  const signature = headers.get(HEADER_SIGNATURE);
  if (!timestamp || !nonce || !signature || !/^\d{1,12}$/.test(timestamp) || nonce.length < 16 || nonce.length > 128) {
    return { ok: false, reason: 'missing' };
  }
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > SIGNATURE_MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'expired' };
  }
  const expected = Buffer.from(sign(key, { timestamp, nonce, ...request }));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'invalid' };
  return { ok: true, nonce };
}
