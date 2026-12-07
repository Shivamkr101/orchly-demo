/** Which web data provider an environment uses, without loading any client (lib/env reads it at startup). */
import type { WebDataVendor } from './types';

type Env = Record<string, string | undefined>;

const VENDORS: WebDataVendor[] = ['context-dev', 'firecrawl', 'brightdata', 'builtin'];
const val = (env: Env, name: string) => env[name]?.trim() || null;

/** Whether a provider has what it needs in `env`. */
export function webDataConfigured(vendor: WebDataVendor, env: Env = process.env): boolean {
  switch (vendor) {
    case 'context-dev': return Boolean(val(env, 'CONTEXT_DEV_API_KEY'));
    case 'firecrawl': return Boolean(val(env, 'FIRECRAWL_API_KEY') || val(env, 'FIRECRAWL_API_URL'));
    case 'brightdata': return Boolean(val(env, 'BRIGHTDATA_API_KEY') && val(env, 'BRIGHTDATA_UNLOCKER_ZONE'));
    case 'builtin': return true;
  }
}

/** WEB_DATA_PROVIDER when set (lib/env refuses one that is not configured), else the first configured. */
export function webDataVendor(env: Env = process.env): WebDataVendor {
  const named = val(env, 'WEB_DATA_PROVIDER') as WebDataVendor | null;
  if (named && VENDORS.includes(named)) return named;
  return VENDORS.find((v) => webDataConfigured(v, env)) ?? 'builtin';
}

/**
 * The vendor and unit kind a web data call is billed under, or null when the built-in reader made it,
 * which costs nothing. Bright Data bills page reads as Web Unlocker requests and searches as SERP.
 */
export function webDataMeter(unitKind: string, env: Env = process.env): { vendor: Exclude<WebDataVendor, 'builtin'>; unitKind: string } | null {
  const vendor = webDataVendor(env);
  if (vendor === 'builtin') return null;
  if (vendor === 'brightdata') return { vendor, unitKind: unitKind === 'search' ? 'serp' : 'unlocker' };
  return { vendor, unitKind };
}
