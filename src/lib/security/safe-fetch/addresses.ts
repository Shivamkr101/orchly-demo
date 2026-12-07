/**
 * Which hosts and addresses Orchly may connect to on a tenant's behalf. Pure functions with no
 * runtime imports, so the same rules apply on Node and on Workers.
 */
import { expandIPv6, ipv4ToInt, isIP, isIPv4 } from '@/lib/net/ip';
import type { Resolved } from '@/lib/net/dns/types';

export { expandIPv6 } from '@/lib/net/ip';
export type { Resolved };

export class SafeFetchError extends Error {
  constructor(
    public readonly code: 'bad_url' | 'blocked_host' | 'too_many_redirects' | 'too_large',
    message: string,
  ) {
    super(message);
    this.name = 'SafeFetchError';
  }
}

// Blocked ranges

function inV4(ip: number, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ip & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, includes 169.254.169.254 metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes broadcast
];

function isBlockedV4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => inV4(n, base, bits));
}

const v4FromHextets = (hi: number, lo: number) =>
  `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;

function isBlockedV6(ip: string): boolean {
  const h = expandIPv6(ip);
  if (!h) return true;
  const allZeroPrefix = (n: number) => h.slice(0, n).every((x) => x === 0);

  // :: and ::1
  if (allZeroPrefix(7) && (h[7] === 0 || h[7] === 1)) return true;
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d: judge the embedded v4.
  if (allZeroPrefix(5) && (h[5] === 0xffff || h[5] === 0)) return isBlockedV4(v4FromHextets(h[6], h[7]));
  // IPv4-translated ::ffff:0:a.b.c.d
  if (allZeroPrefix(4) && h[4] === 0xffff && h[5] === 0) return isBlockedV4(v4FromHextets(h[6], h[7]));
  // NAT64 well-known prefix 64:ff9b::/96 reaches whatever v4 is embedded.
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) {
    return isBlockedV4(v4FromHextets(h[6], h[7]));
  }
  // Local-use NAT64 64:ff9b:1::/48: always internal.
  if (h[0] === 0x64 && h[1] === 0xff9b && h[2] === 1) return true;
  // 6to4 2002:AABB:CCDD::/16 embeds a v4 address.
  if (h[0] === 0x2002) return isBlockedV4(v4FromHextets(h[1], h[2]));
  // Teredo 2001:0::/32 (obfuscated client address) and documentation 2001:db8::/32.
  if (h[0] === 0x2001 && (h[1] === 0 || h[1] === 0xdb8)) return true;
  // Discard-only 100::/64.
  if (h[0] === 0x100 && h.slice(1, 4).every((x) => x === 0)) return true;
  // Unique local fc00::/7 (includes AWS fd00:ec2::254), link-local fe80::/10, site-local fec0::/10.
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8.
  if ((h[0] & 0xff00) === 0xff00) return true;
  return false;
}

/** True for any address we must never connect to on a tenant's behalf. Unparseable counts as blocked. */
export function isBlockedAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '');
  if (isIPv4(bare)) return isBlockedV4(bare);
  if (bare.includes(':')) return isBlockedV6(bare);
  return true;
}

// Host names and URLs

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal',
]);

function isBlockedHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h || BLOCKED_HOSTNAMES.has(h)) return true;
  if (/\.(localhost|internal|local|localdomain|home\.arpa)$/.test(h)) return true;
  // A single-label name only resolves through a search domain, which means something internal.
  return !h.includes('.');
}

/** Strips the brackets and zone id a URL hostname or DNS answer can carry around an IPv6 address. */
function unbracket(host: string): string {
  const unbracketed = host.replace(/^\[|\]$/g, '');
  const zone = unbracketed.indexOf('%');
  return zone >= 0 ? unbracketed.slice(0, zone) : unbracketed;
}

/**
 * Checks everything that can be checked without DNS. Returns the parsed URL. The WHATWG parser has
 * already normalised hex, octal and dotless IPv4 (0x7f.1, 2130706433) to dotted form by this point.
 */
export function assertSafeUrlShape(raw: string | URL, allowPrivate = false): URL {
  let u: URL;
  try {
    u = new URL(String(raw));
  } catch {
    throw new SafeFetchError('bad_url', 'Invalid URL.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new SafeFetchError('bad_url', 'Only http and https addresses are allowed.');
  }
  if (u.username || u.password) {
    throw new SafeFetchError('bad_url', 'URLs with credentials are not allowed.');
  }
  if (allowPrivate) return u;
  const host = unbracket(u.hostname);
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new SafeFetchError('blocked_host', `${u.hostname} is a private network address.`);
  } else if (isBlockedHostname(host)) {
    throw new SafeFetchError('blocked_host', `${u.hostname} is not a public host.`);
  }
  return u;
}

/**
 * Resolves a host with `resolve` and refuses it if ANY answer is blocked: whoever controls the name
 * controls the whole answer set, and the connection may use any member of it.
 */
export async function vetHost(
  host: string,
  resolve: (host: string) => Promise<Resolved[]>,
  allowPrivate = false,
): Promise<Resolved[]> {
  const bare = unbracket(host);
  const family = isIP(bare);
  if (family) {
    if (!allowPrivate && isBlockedAddress(bare)) throw new SafeFetchError('blocked_host', `${host} is a private network address.`);
    return [{ address: bare, family }];
  }
  if (!allowPrivate && isBlockedHostname(bare)) throw new SafeFetchError('blocked_host', `${host} is not a public host.`);
  const addrs = await resolve(bare);
  if (!addrs.length) throw new SafeFetchError('blocked_host', `${host} did not resolve.`);
  if (!allowPrivate && addrs.some((a) => isBlockedAddress(a.address))) {
    throw new SafeFetchError('blocked_host', `${host} points to a private network address.`);
  }
  return addrs;
}
