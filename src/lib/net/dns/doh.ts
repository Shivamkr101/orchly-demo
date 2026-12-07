/**
 * DNS over HTTPS (Cloudflare's JSON API), for runtimes without node:dns: Cloudflare Workers.
 * https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/
 */
import { expandIPv6, isIPv4 } from '@/lib/net/ip';
import type { Dns, Resolved } from './types';

const ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const TIMEOUT_MS = 5_000;
const TYPE = { A: 1, AAAA: 28, PTR: 12 } as const;
const NOERROR = 0;
const NXDOMAIN = 3;

interface DohAnswer {
  Status: number;
  Answer?: { type: number; data: string }[];
}

/** The records of one type for a name. NXDOMAIN is an empty answer; any other failure throws. */
async function query(name: string, type: keyof typeof TYPE): Promise<string[]> {
  const url = `${ENDPOINT}?name=${encodeURIComponent(name)}&type=${type}`;
  const res = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`DNS ${type} lookup for ${name} failed with HTTP ${res.status}.`);
  const body = (await res.json()) as DohAnswer;
  if (body.Status === NXDOMAIN) return [];
  if (body.Status !== NOERROR) throw new Error(`DNS ${type} lookup for ${name} failed with status ${body.Status}.`);
  // CNAME hops come back as their own records; only the records at the end of the chain count.
  return (body.Answer ?? []).filter((a) => a.type === TYPE[type]).map((a) => a.data);
}

/** The in-addr.arpa or ip6.arpa name a PTR record lives under. */
export function reverseName(ip: string): string | null {
  if (isIPv4(ip)) return `${ip.split('.').reverse().join('.')}.in-addr.arpa`;
  const hextets = expandIPv6(ip);
  if (!hextets) return null;
  const nibbles = hextets.map((h) => h.toString(16).padStart(4, '0')).join('').split('');
  return `${nibbles.reverse().join('.')}.ip6.arpa`;
}

export const dohDns: Dns = {
  async resolve(host) {
    const [v4, v6] = await Promise.all([query(host, 'A'), query(host, 'AAAA')]);
    return [
      ...v4.map((address): Resolved => ({ address, family: 4 })),
      ...v6.map((address): Resolved => ({ address, family: 6 })),
    ];
  },
  async reverse(ip) {
    const name = reverseName(ip);
    if (!name) throw new Error(`${ip} is not an IP address.`);
    return (await query(name, 'PTR')).map((host) => host.replace(/\.$/, ''));
  },
};
