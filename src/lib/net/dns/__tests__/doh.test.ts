import { afterEach, describe, expect, it, vi } from 'vitest';
import { dohDns, reverseName } from '../doh';

type Answer = { type: number; data: string };

/** Stands in for fetch: DNS-over-HTTPS answers keyed by `name type`. */
function stubDoh(answers: Record<string, { Status?: number; Answer?: Answer[] }>) {
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input);
    expect(url.origin + url.pathname).toBe('https://cloudflare-dns.com/dns-query');
    const hit = answers[`${url.searchParams.get('name')} ${url.searchParams.get('type')}`];
    return Response.json({ Status: hit?.Status ?? 0, Answer: hit?.Answer ?? [] });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('reverseName', () => {
  it('builds in-addr.arpa and ip6.arpa names', () => {
    expect(reverseName('66.249.66.1')).toBe('1.66.249.66.in-addr.arpa');
    expect(reverseName('2001:db8::1')).toBe('1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa');
    expect(reverseName('nope')).toBeNull();
  });
});

describe('dohDns', () => {
  it('resolves A and AAAA addresses and skips the CNAME records on the way', async () => {
    stubDoh({
      'www.example.com A': { Answer: [{ type: 5, data: 'edge.example.net.' }, { type: 1, data: '93.184.215.14' }] },
      'www.example.com AAAA': { Answer: [{ type: 28, data: '2606:2800:21f:cb07:6820:80da:af6b:8b2c' }] },
    });
    await expect(dohDns.resolve('www.example.com')).resolves.toEqual([
      { address: '93.184.215.14', family: 4 },
      { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 },
    ]);
  });

  it('reverses an IP to its PTR names without the trailing dot', async () => {
    stubDoh({ '1.66.249.66.in-addr.arpa PTR': { Answer: [{ type: 12, data: 'crawl-66-249-66-1.googlebot.com.' }] } });
    await expect(dohDns.reverse('66.249.66.1')).resolves.toEqual(['crawl-66-249-66-1.googlebot.com']);
  });

  it('answers NXDOMAIN with nothing and throws on a failed lookup', async () => {
    stubDoh({ '9.9.9.9.in-addr.arpa PTR': { Status: 3 }, '8.8.8.8.in-addr.arpa PTR': { Status: 2 } });
    await expect(dohDns.reverse('9.9.9.9')).resolves.toEqual([]);
    await expect(dohDns.reverse('8.8.8.8')).rejects.toThrow(/status 2/);
  });
});
