import { dns } from '@/lib/net/dns'

/**
 * Is a request that says it is GPTBot really GPTBot?
 *
 * A user agent is just a string, and scrapers borrow the big names: measured on 90 days of our own
 * traffic, every "Google-Extended" visit and ~60% of "GPTBot" visits came from addresses
 * the vendor does not own, many from Google Cloud regions. So each bot visit is checked the way its
 * vendor documents, while the raw IP is still in hand (only a hash is stored, so history cannot be
 * checked later):
 *
 *   1. the vendor's published IP ranges, fetched and cached for a day;
 *   2. for vendors that document it, reverse DNS: the IP's hostname must sit under the vendor's
 *      domain AND resolve back to the same IP (a PTR record alone is trivially faked).
 *
 * The result is 'verified', 'spoofed', or 'unknown'. Unknown is never counted as fake: it covers
 * vendors that publish no way to check (Anthropic, Meta), a missing IP, and a lookup that failed or
 * timed out. Only a definite miss against a vendor's own data is 'spoofed'.
 */

export type BotVerification = 'verified' | 'spoofed' | 'unknown'

interface Vendor {
  bots: string[]
  /** Published IP range lists (JSON with ipv4Prefix / ipv6Prefix entries). */
  lists?: string[]
  /** Hostname suffixes for forward-confirmed reverse DNS. */
  rdns?: string[]
  /**
   * Whether a miss means spoofed. Off where the vendor's list is known to be incomplete, so a miss
   * only proves we could not confirm it.
   */
  strict: boolean
}

/** Keyed by vendor; bot names are the `botName`s in AI_BOT_PATTERNS (a test holds them in step). */
export const VENDORS: Record<string, Vendor> = {
  google: {
    bots: ['Googlebot', 'Googlebot-Image', 'Googlebot-Video', 'Googlebot-News', 'GoogleOther', 'Storebot-Google', 'Google-Extended'],
    lists: [
      'https://developers.google.com/static/search/apis/ipranges/googlebot.json',
      'https://developers.google.com/static/search/apis/ipranges/special-crawlers.json',
      'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers.json',
      'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers-google.json',
    ],
    // Not googleusercontent.com: that is every Google Cloud VM, so it would pass any scraper hosted
    // there. Google's user-triggered fetchers that use it are in the IP lists above.
    rdns: ['googlebot.com', 'google.com'],
    strict: true,
  },
  // Google's AI agents and fetchers: same lists and DNS as Googlebot, but not all are documented as
  // coming from them, so a miss stays unknown.
  'google-ai': {
    bots: ['Google-Agent', 'GoogleAgent-Mariner', 'Gemini-Deep-Research', 'Google-NotebookLM', 'Google-CloudVertexBot'],
    lists: [
      'https://developers.google.com/static/search/apis/ipranges/googlebot.json',
      'https://developers.google.com/static/search/apis/ipranges/special-crawlers.json',
      'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers.json',
      'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers-google.json',
    ],
    rdns: ['googlebot.com', 'google.com'],
    strict: false,
  },
  bing: {
    bots: ['Bingbot'],
    lists: ['https://www.bing.com/toolbox/bingbot.json'],
    rdns: ['search.msn.com'],
    strict: true,
  },
  openai: {
    bots: ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User'],
    lists: ['https://openai.com/gptbot.json', 'https://openai.com/searchbot.json', 'https://openai.com/chatgpt-user.json'],
    strict: true,
  },
  perplexity: {
    bots: ['PerplexityBot', 'Perplexity-User'],
    lists: ['https://www.perplexity.ai/perplexitybot.json', 'https://www.perplexity.ai/perplexity-user.json'],
    strict: true,
  },
  apple: {
    bots: ['Applebot'],
    lists: ['https://search.developer.apple.com/applebot.json'],
    // Apple's list is short; its documented check is the reverse DNS below.
    rdns: ['applebot.apple.com'],
    strict: true,
  },
  duckduckgo: {
    bots: ['DuckDuckBot', 'DuckAssistBot'],
    lists: ['https://duckduckgo.com/duckduckbot.json', 'https://duckduckgo.com/duckassistbot.json'],
    strict: true,
  },
  amazon: { bots: ['Amazonbot'], rdns: ['crawl.amazonbot.amazon'], strict: true },
  // Newer Amazon fetchers: Amazon documents no check for them yet, so a match verifies and a miss
  // stays unknown.
  'amazon-fetchers': { bots: ['Amazon-SearchBot', 'Amazon-User', 'AmazonBuyForMe'], rdns: ['crawl.amazonbot.amazon'], strict: false },
  yandex: { bots: ['YandexBot'], rdns: ['yandex.ru', 'yandex.net', 'yandex.com'], strict: true },
  yahoo: { bots: ['Yahoo Slurp'], rdns: ['crawl.yahoo.net'], strict: true },
  baidu: { bots: ['Baiduspider'], rdns: ['baidu.com', 'baidu.jp'], strict: true },
  huawei: { bots: ['PetalBot'], rdns: ['petalsearch.com'], strict: true },
  // Common Crawl's list matched 2% of 90 days of CCBot visits: too thin to call a miss fake.
  commoncrawl: { bots: ['CCBot'], lists: ['https://index.commoncrawl.org/ccbot.json'], strict: false },
}

const VENDOR_BY_BOT = new Map(Object.entries(VENDORS).flatMap(([key, v]) => v.bots.map((b) => [b, key] as const)))

// IP ranges

interface Range { v6: boolean; base: bigint; mask: bigint }

// BigInt() calls, not literals: the build targets ES2017.
const ZERO = BigInt(0), ONE = BigInt(1), EIGHT = BigInt(8), SIXTEEN = BigInt(16)

function parseIp(ip: string): { v6: boolean; n: bigint } | null {
  const s = ip.trim().toLowerCase()
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return parseIp(mapped[1])
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const parts = s.split('.').map(Number)
    if (parts.some((p) => p > 255)) return null
    return { v6: false, n: parts.reduce((a, p) => (a << EIGHT) + BigInt(p), ZERO) }
  }
  if (!s.includes(':')) return null
  const [head, tail = ''] = s.split('::')
  const h = head ? head.split(':') : []
  const t = s.includes('::') ? (tail ? tail.split(':') : []) : []
  const groups = s.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return { v6: true, n: groups.reduce((a, g) => (a << SIXTEEN) + BigInt(parseInt(g, 16)), ZERO) }
}

export function parseCidr(cidr: string): Range | null {
  const [addr, bitsStr] = cidr.split('/')
  const ip = parseIp(addr)
  if (!ip) return null
  const width = ip.v6 ? 128 : 32
  const bits = bitsStr === undefined ? width : Number(bitsStr)
  const mask = ((ONE << BigInt(width)) - ONE) ^ ((ONE << BigInt(width - bits)) - ONE)
  return { v6: ip.v6, base: ip.n & mask, mask }
}

/** Every CIDR string in a vendor list, whatever its exact JSON shape. */
export function extractCidrs(json: string): string[] {
  return [...json.matchAll(/"([0-9a-fA-F:.]+\/\d{1,3})"/g)].map((m) => m[1])
}

export function ipInRanges(ip: string, ranges: Range[]): boolean {
  const p = parseIp(ip)
  if (!p) return false
  return ranges.some((r) => r.v6 === p.v6 && (p.n & r.mask) === r.base)
}

const LIST_TTL = 24 * 3600 * 1000
const lists = new Map<string, { at: number; ranges: Range[] | null }>()

/** A vendor's ranges, or null when no list could be fetched (then a list miss proves nothing). */
async function vendorRanges(key: string, urls: string[]): Promise<Range[] | null> {
  const hit = lists.get(key)
  if (hit && Date.now() - hit.at < LIST_TTL) return hit.ranges
  const results = await Promise.all(urls.map(async (u) => {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(3000), next: { revalidate: 86400 } } as RequestInit)
      return res.ok ? extractCidrs(await res.text()) : null
    } catch {
      return null
    }
  }))
  // All-or-nothing: with one list missing, a genuine bot from that list would read as spoofed.
  const ranges = results.every(Boolean) ? results.flat().map((c) => parseCidr(c!)).filter((r): r is Range => !!r) : null
  lists.set(key, { at: Date.now(), ranges })
  return ranges
}

// Reverse DNS

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])

/** true: confirmed under a domain; false: no such hostname; null: could not tell. */
async function rdnsConfirms(ip: string, domains: string[]): Promise<boolean | null> {
  try {
    const resolver = await dns()
    // No PTR record at all is an answer (an empty list); a failed lookup throws and is not.
    const names = await withTimeout(resolver.reverse(ip), 1500)
    const host = names.find((n) => domains.some((d) => n === d || n.endsWith(`.${d}`)))
    if (!host) return false
    const addrs = await withTimeout(resolver.resolve(host), 1500)
    // Compare parsed, not as text: one IPv6 address has several spellings.
    const want = parseIp(ip)?.n
    return addrs.some((a) => parseIp(a.address)?.n === want)
  } catch {
    return null
  }
}

// Verdict

const VERDICT_TTL = 6 * 3600 * 1000
const verdicts = new Map<string, { at: number; v: BotVerification }>()

/** Check one bot visit. Never throws; anything uncertain is 'unknown'. */
export async function verifyBot(botName: string | null | undefined, ip: string | null | undefined): Promise<BotVerification> {
  const key = botName ? VENDOR_BY_BOT.get(botName) : undefined
  if (!key || !ip || !parseIp(ip)) return 'unknown'
  const cacheKey = `${key}|${ip}`
  const cached = verdicts.get(cacheKey)
  if (cached && Date.now() - cached.at < VERDICT_TTL) return cached.v

  const vendor = VENDORS[key]
  let v: BotVerification = 'unknown'
  const ranges = vendor.lists ? await vendorRanges(key, vendor.lists) : null
  if (ranges && ipInRanges(ip, ranges)) {
    v = 'verified'
  } else {
    const rdns = vendor.rdns ? await rdnsConfirms(ip, vendor.rdns) : null
    if (rdns === true) v = 'verified'
    else if (vendor.strict && (rdns === false || (rdns === null && !vendor.rdns && ranges))) v = 'spoofed'
  }

  if (verdicts.size > 10000) verdicts.clear()
  verdicts.set(cacheKey, { at: Date.now(), v })
  return v
}
