/**
 * Live web data for the whole app: page scrapes, screenshots, web search, site URL maps and visual
 * style. Every caller goes through `getWebData()`; nothing imports a provider client directly.
 * WEB_DATA_PROVIDER picks the provider; unset, the first configured one wins, else the built-in
 * one, which needs no account (docs/platform/web-data.md).
 */
import { BrightDataWebData } from './brightdata';
import { BuiltinWebData } from './builtin';
import { ContextDevClient } from './context-dev';
import { FirecrawlWebData } from './firecrawl';
import type { WebDataClient } from './types';
import { webDataVendor } from './vendor';

export * from './types';

let client: WebDataClient | null = null;

export function getWebData(): WebDataClient {
  if (client) return client;
  const env = process.env;
  const val = (name: string) => env[name]?.trim() || null;
  switch (webDataVendor(env)) {
    case 'context-dev':
      client = new ContextDevClient(val('CONTEXT_DEV_API_KEY') ?? '');
      break;
    case 'firecrawl':
      client = new FirecrawlWebData(val('FIRECRAWL_API_KEY'), (val('FIRECRAWL_API_URL') ?? 'https://api.firecrawl.dev').replace(/\/+$/, ''));
      break;
    case 'brightdata':
      client = new BrightDataWebData(val('BRIGHTDATA_UNLOCKER_ZONE') ?? '', val('BRIGHTDATA_SERP_ZONE'));
      break;
    default:
      client = new BuiltinWebData();
  }
  return client;
}
