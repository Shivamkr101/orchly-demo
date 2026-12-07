import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sign } from '../../src/lib/wordpress/signature';
import { SIGNATURE_VECTOR } from '../../src/lib/wordpress/__tests__/signature-vector';
import { api, authHeaders, clearDebugLog, connect, KEY, mockRequests, orchlyNotices, php, SITE } from './helpers';

const STATUS_URL = `${SITE}/wp-json/orchly/v2/status`;

describe('request signing and key storage', () => {
  beforeAll(async () => {
    clearDebugLog();
    await connect();
  });

  afterAll(async () => {
    await connect();
    expect(orchlyNotices()).toEqual([]);
  });

  it('signs identically in PHP and TypeScript', () => {
    const v = SIGNATURE_VECTOR;
    const fromPhp = php(
      `$s = 'Orchly\\Support\\Signature';
       $body = json_encode(array('changes' => array(array('field' => 'title', 'value' => "Caf\\u{e9} & <b>"))), JSON_UNESCAPED_UNICODE);
       $canonical = $s::canonical_path('${v.path}', array('b' => '2', 'a' => 'x y/!', 'include' => 'content', 'rest_route' => '/ignored'));
       echo $canonical . '|' . $s::sign('${v.key}', '${v.timestamp}', '${v.nonce}', '${v.method}', $canonical, $body) . '|' . $s::key_id('${v.key}');`,
    );
    expect(fromPhp).toBe(`${v.canonical}|${v.signature}|${v.keyId}`);
    expect(sign(v.key, { timestamp: v.timestamp, nonce: v.nonce, method: v.method, path: v.path, query: v.query, body: v.body })).toBe(v.signature);
  });

  it('rejects the key sent in the clear instead of a signature', async () => {
    const res = await fetch(STATUS_URL, { headers: { 'X-Orchly-Key': KEY } });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('orchly_unsigned');
  });

  it('rejects a request whose body was changed after it was signed', async () => {
    const url = `${SITE}/wp-json/orchly/v2/changes`;
    const body = JSON.stringify({ dry_run: true, changes: [{ field: 'robots_txt', value: 'User-agent: *' }] });
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...authHeaders(KEY, 'POST', url, body), 'Content-Type': 'application/json' },
      body: body.replace('User-agent: *', 'Disallow: /'),
    });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('orchly_unauthorized');
  });

  it('rejects a signature made for a different query', async () => {
    const signedFor = `${SITE}/wp-json/orchly/v2/content/resolve?url=${encodeURIComponent(`${SITE}/a/`)}`;
    const sentTo = `${SITE}/wp-json/orchly/v2/content/resolve?url=${encodeURIComponent(`${SITE}/b/`)}`;
    const res = await fetch(sentTo, { headers: authHeaders(KEY, 'GET', signedFor) });
    expect(res.status).toBe(401);
  });

  it('accepts a signed request once and refuses the same request again', async () => {
    const headers = authHeaders(KEY, 'GET', STATUS_URL);
    expect((await fetch(STATUS_URL, { headers })).status).toBe(200);
    const replay = await fetch(STATUS_URL, { headers });
    expect(replay.status).toBe(401);
    expect((await replay.json()).code).toBe('orchly_replayed');
  });

  it('rejects a request signed more than five minutes ago', async () => {
    const res = await fetch(STATUS_URL, { headers: authHeaders(KEY, 'GET', STATUS_URL, undefined, Date.now() - 10 * 60_000) });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('orchly_signature_expired');
  });

  it('signs its own requests to Orchly and never sends the key', async () => {
    await connect();
    const [handshake] = await mockRequests('/api/plugins/wordpress/handshake');
    expect(handshake.signature).toBe('valid');
    expect(JSON.stringify(handshake)).not.toContain(KEY);
  });

  it('stores the key encrypted', () => {
    const stored = php(`echo get_option('orchly_api_key');`);
    expect(stored.startsWith('orchly:v1:')).toBe(true);
    expect(stored).not.toContain(KEY);
    expect(php(`echo Orchly\\Settings::key();`)).toBe(KEY);
  });

  it('says so when the stored key can no longer be decrypted', async () => {
    php(`update_option('orchly_api_key', 'orchly:v1:' . base64_encode(random_bytes(64)));`);
    const { status, json } = await api('GET', 'status');
    expect(status).toBe(401);
    expect(json.code).toBe('orchly_key_unreadable');
    expect(php(`echo Orchly\\Api\\Client::handshake() ? 'ok' : Orchly\\Settings::connection()['error_code'];`)).toBe('key_unreadable');
    await connect();
  });
});
