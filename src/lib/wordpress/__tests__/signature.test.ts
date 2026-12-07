import { describe, expect, it } from 'vitest';
import { canonicalPath, keyId, sign, signedHeaders, verifySignature } from '../signature';
import { SIGNATURE_VECTOR } from './signature-vector';

const headersOf = (h: Record<string, string>) => ({ get: (name: string) => h[name] ?? null });

describe('request signatures', () => {
  it('matches the shared vector', () => {
    const v = SIGNATURE_VECTOR;
    expect(canonicalPath(v.path, v.query)).toBe(v.canonical);
    expect(keyId(v.key)).toBe(v.keyId);
    expect(sign(v.key, { timestamp: v.timestamp, nonce: v.nonce, method: v.method, path: v.path, query: v.query, body: v.body })).toBe(v.signature);
  });

  it('orders and encodes the query the same whatever order it was built in', () => {
    const a = canonicalPath('/r', new URLSearchParams('z=1&a=%2F&m=hello+world'));
    const b = canonicalPath('/r', { m: 'hello world', a: '/', z: 1, empty: '', none: undefined });
    expect(a).toBe('/r?a=%2F&m=hello%20world&z=1');
    expect(b).toBe(a);
    expect(canonicalPath('/r', {})).toBe('/r');
  });

  it('verifies its own headers and rejects any change to what was signed', () => {
    const request = { method: 'POST', path: '/orchly/v2/changes', query: { a: '1' }, body: '{"x":1}' };
    const headers = headersOf(signedHeaders('orchly_wp_key', request));
    expect(verifySignature('orchly_wp_key', headers, request).ok).toBe(true);
    expect(verifySignature('orchly_wp_other', headers, request)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifySignature('orchly_wp_key', headers, { ...request, body: '{"x":2}' })).toEqual({ ok: false, reason: 'invalid' });
    expect(verifySignature('orchly_wp_key', headers, { ...request, method: 'GET' })).toEqual({ ok: false, reason: 'invalid' });
    expect(verifySignature('orchly_wp_key', headers, { ...request, query: { a: '2' } })).toEqual({ ok: false, reason: 'invalid' });
    expect(verifySignature('orchly_wp_key', headers, { ...request, path: '/orchly/v2/changes/revert' })).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects an old request and one with no signature', () => {
    const request = { method: 'GET', path: '/api/plugins/wordpress/stats' };
    const old = headersOf(signedHeaders('orchly_wp_key', request, { now: Date.now() - 10 * 60_000 }));
    expect(verifySignature('orchly_wp_key', old, request)).toEqual({ ok: false, reason: 'expired' });
    expect(verifySignature('orchly_wp_key', headersOf({}), request)).toEqual({ ok: false, reason: 'missing' });
  });

  it('names the key by id only when asked', () => {
    const request = { method: 'GET', path: '/x' };
    expect(signedHeaders('orchly_wp_key', request)['X-Orchly-Key-Id']).toBeUndefined();
    expect(signedHeaders('orchly_wp_key', request, { withKeyId: true })['X-Orchly-Key-Id']).toBe(keyId('orchly_wp_key'));
  });
});
