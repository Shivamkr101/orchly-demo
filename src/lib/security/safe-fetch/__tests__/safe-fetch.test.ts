import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  __setResolverForTests,
  assertPublicUrl,
  assertSafeUrlShape,
  expandIPv6,
  isBlockedAddress,
  safeFetch,
  SafeFetchError,
} from '..';

describe('isBlockedAddress', () => {
  it('blocks private, loopback, link-local, CGNAT, benchmark, multicast and reserved v4', () => {
    for (const ip of [
      '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.8.8.8', '169.254.169.254',
      '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.168.1.1', '198.18.0.1', '198.19.255.255',
      '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it('allows public v4', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '198.20.0.1', '104.16.0.1']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('blocks v6 loopback, ULA, link-local, multicast and embedded private v4 in every wrapper', () => {
    for (const ip of [
      '::', '::1', 'fd00::1', 'fc12::1', 'fd00:ec2::254', 'fe80::1', 'fe80::1%eth0', 'fec0::1', 'ff02::1',
      '::ffff:10.0.0.1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::127.0.0.1',
      '64:ff9b::a9fe:a9fe', '64:ff9b::10.0.0.1', '64:ff9b:1::1', '2002:7f00:1::', '2002:a9fe:a9fe::1',
      '2001:db8::1', '2001:0:4136:e378::1', '100::1', '[::1]',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it('allows public v6, including public v4 behind NAT64 and 6to4', () => {
    for (const ip of ['2606:4700::1111', '2001:4860:4860::8888', '64:ff9b::808:808', '2002:808:808::1', '::ffff:8.8.8.8']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('treats garbage as blocked', () => {
    expect(isBlockedAddress('not-an-ip')).toBe(true);
    expect(isBlockedAddress('')).toBe(true);
  });

  it('expands IPv6 forms', () => {
    expect(expandIPv6('::ffff:1.2.3.4')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x102, 0x304]);
    expect(expandIPv6('2001:db8::1')).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
    expect(expandIPv6('nope')).toBeNull();
  });
});

describe('assertSafeUrlShape', () => {
  it('rejects non-http schemes and credentials', () => {
    for (const u of ['file:///etc/passwd', 'ftp://example.com', 'gopher://example.com', 'javascript:alert(1)', 'not a url']) {
      expect(() => assertSafeUrlShape(u), u).toThrow(SafeFetchError);
    }
    expect(() => assertSafeUrlShape('https://user:pass@example.com/')).toThrow(/credentials/);
  });

  it('rejects internal names and every spelling of a private IP literal', () => {
    for (const u of [
      'http://localhost/', 'http://foo.localhost/', 'http://metadata.google.internal/computeMetadata/v1/',
      'http://metadata/', 'http://intranet/', 'http://printer.local/', 'http://169.254.169.254/latest/meta-data/',
      'http://0x7f000001/', 'http://2130706433/', 'http://017700000001/', 'http://127.1/', 'http://0x7f.0.0.1/',
      'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[64:ff9b::a9fe:a9fe]/',
      'http://0/', 'http://100.100.100.200/',
    ]) {
      expect(() => assertSafeUrlShape(u), u).toThrow(SafeFetchError);
    }
  });

  it('accepts ordinary public URLs', () => {
    expect(assertSafeUrlShape('https://example.com/a?b=1').hostname).toBe('example.com');
    expect(assertSafeUrlShape('http://8.8.8.8/').hostname).toBe('8.8.8.8');
  });
});

describe('safeFetch against a local server', () => {
  let server: http.Server;
  let port = 0;
  const hits: string[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits.push(`${req.headers.host} ${req.url} auth=${req.headers.authorization ?? ''}`);
      if (req.url === '/redirect-private') {
        res.writeHead(302, { location: 'http://admin:pw@169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      if (req.url === '/redirect-same') {
        res.writeHead(301, { location: '/ok' });
        return res.end();
      }
      if (req.url === '/redirect-cross') {
        res.writeHead(302, { location: `http://other.example:${port}/ok` });
        return res.end();
      }
      if (req.url === '/loop') {
        res.writeHead(302, { location: '/loop' });
        return res.end();
      }
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('x'.repeat(4096));
        res.write('x'.repeat(4096));
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('hello');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  afterEach(() => {
    __setResolverForTests(null);
    hits.length = 0;
  });

  it('refuses a public-looking name that resolves to a private address', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    await expect(safeFetch(`http://evil.example:${port}/`)).rejects.toMatchObject({ code: 'blocked_host' });
    expect(hits).toHaveLength(0);
  });

  it('refuses when any one of several answers is private', async () => {
    __setResolverForTests(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]);
    await expect(assertPublicUrl('https://mixed.example/')).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('connects to the address the vetted lookup returned (pinning)', async () => {
    // allowPrivate lets the vetted lookup hand back loopback, which proves the socket uses OUR
    // lookup result rather than resolving the name again.
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    const res = await safeFetch(`http://pinned.example:${port}/`, {}, { allowPrivate: true });
    expect(res).toBeInstanceOf(Response);
    expect(await res.text()).toBe('hello');
    expect(hits[0]).toContain('pinned.example');
  });

  it('asks DNS exactly once per connection, so a rebinding answer has no second lookup to win', async () => {
    let calls = 0;
    __setResolverForTests(async () => {
      calls += 1;
      return [{ address: calls === 1 ? '127.0.0.1' : '10.9.9.9', family: 4 }];
    });
    const res = await safeFetch(`http://rebind.example:${port}/`, {}, { allowPrivate: true });
    expect(await res.text()).toBe('hello');
    expect(calls).toBe(1);
  });

  it('re-checks every redirect hop', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    // The first hop is only reachable with allowPrivate, so the redirect is refused by the checks
    // that still apply then (credentials in the URL), proving the hop is checked at all.
    await expect(safeFetch(`http://r.example:${port}/redirect-private`, {}, { allowPrivate: true })).rejects.toMatchObject({
      code: 'bad_url',
    });
  });

  it('follows same-origin redirects and reports the final URL', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    const res = await safeFetch(`http://r.example:${port}/redirect-same`, {}, { allowPrivate: true });
    expect(res.status).toBe(200);
    expect(res.url).toBe(`http://r.example:${port}/ok`);
    expect(res.redirected).toBe(true);
  });

  it('drops credentials on a cross-origin redirect', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    const res = await safeFetch(`http://a.example:${port}/redirect-cross`, { headers: { authorization: 'Bearer x' } }, { allowPrivate: true });
    await res.text();
    expect(hits[0]).toContain('auth=Bearer x');
    expect(hits[1]).toContain('other.example');
    expect(hits[1]).toContain('auth=');
    expect(hits[1]).not.toContain('Bearer');
  });

  it('caps redirects', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    await expect(safeFetch(`http://l.example:${port}/loop`, {}, { allowPrivate: true, maxRedirects: 3 })).rejects.toMatchObject({
      code: 'too_many_redirects',
    });
  });

  it('returns the redirect itself in manual mode', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    const res = await safeFetch(`http://m.example:${port}/redirect-same`, { redirect: 'manual' }, { allowPrivate: true });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/ok');
  });

  it('cuts the body off at maxBytes while streaming', async () => {
    __setResolverForTests(async () => [{ address: '127.0.0.1', family: 4 }]);
    const res = await safeFetch(`http://b.example:${port}/big`, {}, { allowPrivate: true, maxBytes: 5000 });
    await expect(res.text()).rejects.toThrow(/larger than 5000/);
  });

  it('times out', async () => {
    __setResolverForTests(() => new Promise(() => {}));
    await expect(safeFetch(`http://slow.example:${port}/`, {}, { allowPrivate: true, timeoutMs: 100 })).rejects.toThrow();
  });
});
