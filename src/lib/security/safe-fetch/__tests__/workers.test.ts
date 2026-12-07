import { afterEach, describe, expect, it, vi } from 'vitest';

type Answer = { type: number; data: string };

/** Stands in for the Worker's global fetch: DNS-over-HTTPS answers by host, and a site that records hits. */
function stubNetwork(dns: Record<string, { A?: Answer[]; AAAA?: Answer[] }>) {
  const sent: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'cloudflare-dns.com') {
      expect(new Headers(init?.headers).get('accept')).toBe('application/dns-json');
      const type = url.searchParams.get('type') as 'A' | 'AAAA';
      const host = dns[url.searchParams.get('name')!];
      // Status 3 is NXDOMAIN, which the real API sends for a name that does not exist.
      return Response.json(host ? { Status: 0, Answer: host[type] ?? [] } : { Status: 3 });
    }
    sent.push(url.toString());
    if (url.pathname === '/hop') return new Response(null, { status: 302, headers: { location: 'http://internal.example/' } });
    return new Response('hello', { status: 200 });
  });
  return sent;
}

async function loadOnWorkers() {
  vi.resetModules();
  vi.stubGlobal('navigator', { userAgent: 'Cloudflare-Workers' });
  return import('..');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('safeFetch on Workers', () => {
  it('fetches a host whose answers are all public', async () => {
    const sent = stubNetwork({ 'site.example': { A: [{ type: 1, data: '93.184.215.14' }] } });
    const { safeFetch } = await loadOnWorkers();
    const res = await safeFetch('https://site.example/page');
    expect(await res.text()).toBe('hello');
    expect(sent).toEqual(['https://site.example/page']);
  });

  it('refuses a host with a private answer before sending anything to it', async () => {
    const sent = stubNetwork({
      'rebind.example': { A: [{ type: 1, data: '93.184.215.14' }], AAAA: [{ type: 28, data: 'fd00:ec2::254' }] },
    });
    const { safeFetch } = await loadOnWorkers();
    await expect(safeFetch('https://rebind.example/')).rejects.toMatchObject({ code: 'blocked_host' });
    expect(sent).toEqual([]);
  });

  it('checks every redirect hop again', async () => {
    const sent = stubNetwork({
      'site.example': { A: [{ type: 1, data: '93.184.215.14' }] },
      'internal.example': { A: [{ type: 1, data: '10.0.0.5' }] },
    });
    const { safeFetch } = await loadOnWorkers();
    await expect(safeFetch('https://site.example/hop')).rejects.toMatchObject({ code: 'blocked_host' });
    expect(sent).toEqual(['https://site.example/hop']);
  });

  it('refuses a host that does not resolve', async () => {
    stubNetwork({});
    const { safeFetch } = await loadOnWorkers();
    await expect(safeFetch('https://nowhere.example/')).rejects.toMatchObject({ code: 'blocked_host' });
  });
});
