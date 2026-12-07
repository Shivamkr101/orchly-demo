/**
 * A signed request both implementations must agree on byte for byte. Checked against TypeScript in
 * `signature.test.ts` and against the plugin's PHP in `wordpress-plugin-dev/e2e/security.test.ts`.
 */
export const SIGNATURE_VECTOR = {
  key: 'orchly_wp_TestVectorKey0000000000000000000000',
  timestamp: '1789400000',
  nonce: '0123456789abcdef0123456789abcdef',
  method: 'POST',
  path: '/orchly/v2/changes',
  query: { b: '2', a: 'x y/!', include: 'content', rest_route: '/ignored' },
  body: JSON.stringify({ changes: [{ field: 'title', value: 'Café & <b>' }] }),
  canonical: '/orchly/v2/changes?a=x%20y%2F%21&b=2&include=content',
  keyId: '594abbb47275bfec',
  signature: 'v1=e3220d8b01e5eba969181b31d40a4907b0e86c0312f5c77c488842ed1b45577d',
};
