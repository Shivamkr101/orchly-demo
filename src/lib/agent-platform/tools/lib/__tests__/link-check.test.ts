import { describe, it, expect, vi, afterEach } from 'vitest';
import { extractLinks, findDeadLinks } from '../link-check';
import { safeFetch, SafeFetchError } from '@/lib/security/safe-fetch';

// Links are checked through the SSRF-safe fetch, so that is what the test stands in for.
vi.mock('@/lib/security/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/safe-fetch')>()),
  safeFetch: vi.fn(),
}));

afterEach(() => vi.mocked(safeFetch).mockReset());

describe('extractLinks', () => {
  it('finds each external link once, skips images, and keeps its sentence', () => {
    const md = 'Intro. HBR found [64% fail](https://hbr.org/x) last year.\n\n![img](https://cdn.com/a.png) [again](https://hbr.org/x)';
    const links = extractLinks(md);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe('https://hbr.org/x');
    expect(links[0].context).toContain('HBR found');
  });
});

describe('findDeadLinks', () => {
  it('flags 404 and unknown hosts, but not bot-blocking 403s or timeouts', async () => {
    vi.mocked(safeFetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('internal')) throw new SafeFetchError('blocked_host', 'private');
      if (url.includes('missing')) return new Response(null, { status: 404 });
      if (url.includes('blocked')) return new Response(null, { status: 403 });
      if (url.includes('nohost')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
      if (url.includes('slow')) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      return new Response(null, { status: 200 });
    });
    const md = ['[a](https://ok.com/a)', '[b](https://x.com/missing)', '[c](https://g2.com/blocked)', '[d](https://nohost.invalid/)', '[e](https://x.com/slow)', '[f](https://internal.corp.example/)'].join(' ');
    const dead = await findDeadLinks(md);
    expect(dead.map((d) => d.url).sort()).toEqual(['https://internal.corp.example/', 'https://nohost.invalid/', 'https://x.com/missing']);
  });
});
