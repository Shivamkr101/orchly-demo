import { afterEach, describe, expect, it, vi } from 'vitest';

const reverse = vi.fn();
const lookup = vi.fn();
vi.mock('node:dns', () => ({ promises: { reverse: (...a: unknown[]) => reverse(...a), lookup: (...a: unknown[]) => lookup(...a) } }));

import { VENDORS, extractCidrs, ipInRanges, parseCidr, verifyBot } from '../verify-bot';
import { AI_BOT_PATTERNS } from '../patterns';

const ranges = (...c: string[]) => c.map((x) => parseCidr(x)!);

describe('IP ranges', () => {
  it('matches IPv4 and IPv6 CIDRs', () => {
    const r = ranges('66.249.64.0/27', '2001:4860:4801:10::/64');
    expect(ipInRanges('66.249.64.31', r)).toBe(true);
    expect(ipInRanges('66.249.64.32', r)).toBe(false);
    expect(ipInRanges('2001:4860:4801:10::abcd', r)).toBe(true);
    expect(ipInRanges('2001:4860:4801:11::1', r)).toBe(false);
    expect(ipInRanges('::ffff:66.249.64.1', r)).toBe(true);
    expect(ipInRanges('not-an-ip', r)).toBe(false);
  });

  it('reads CIDRs from any vendor JSON shape', () => {
    const json = '{"prefixes":[{"ipv4Prefix":"20.171.206.0/24"},{"ipv6Prefix":"2a01:111::/32"}],"x":"1.2.3.4"}';
    expect(extractCidrs(json)).toEqual(['20.171.206.0/24', '2a01:111::/32']);
  });
});

describe('verifyBot', () => {
  afterEach(() => { vi.unstubAllGlobals(); reverse.mockReset(); lookup.mockReset(); });

  const lists = (body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));

  it('verifies an IP in the vendor list and flags one outside it', async () => {
    lists('{"prefixes":[{"ipv4Prefix":"20.171.206.0/24"}]}');
    expect(await verifyBot('GPTBot', '20.171.206.9')).toBe('verified');
    expect(await verifyBot('GPTBot', '34.77.1.1')).toBe('spoofed');
  });

  it('falls back to forward-confirmed reverse DNS', async () => {
    lists('{"prefixes":[]}');
    reverse.mockResolvedValue(['17-58-101-1.applebot.apple.com']);
    lookup.mockResolvedValue([{ address: '17.58.101.1', family: 4 }]);
    expect(await verifyBot('Applebot', '17.58.101.1')).toBe('verified');

    reverse.mockResolvedValue(['fake.applebot.apple.com']);
    lookup.mockResolvedValue([{ address: '9.9.9.9', family: 4 }]);
    expect(await verifyBot('Applebot', '17.58.101.2')).toBe('spoofed');
  });

  it('never calls a failed lookup fake', async () => {
    reverse.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }));
    expect(await verifyBot('Amazonbot', '52.1.1.1')).toBe('unknown');
  });

  it('leaves bots with no published check, and missing IPs, unknown', async () => {
    expect(await verifyBot('ClaudeBot', '1.2.3.4')).toBe('unknown');
    expect(await verifyBot('GPTBot', null)).toBe('unknown');
  });

  it('names only bots that exist in AI_BOT_PATTERNS', () => {
    const known = new Set(AI_BOT_PATTERNS.map((p) => p.botName));
    for (const v of Object.values(VENDORS)) for (const b of v.bots) expect(known.has(b), b).toBe(true);
  });
});
