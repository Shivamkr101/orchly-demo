/**
 * Bing crawl-health and index-count sync (GetCrawlStats -> Postgres bing_crawl_daily). Bing reports
 * indexing as a daily index count plus crawl outcomes by HTTP code, its own taxonomy.
 */
import type { Db } from '@/lib/supabase/db';
import { bingDate } from './ingest';
import type { GetStats } from './ingest';

const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

export async function syncBingCrawlStats(
  admin: Db, workspaceId: string, siteUrl: string, getStats: GetStats,
): Promise<number> {
  const rows = await getStats('GetCrawlStats');
  const mapped = rows.map((r) => ({
    workspace_id: workspaceId, site_url: siteUrl, date: bingDate(r.Date ?? ''),
    in_index: n(r.InIndex), crawled_pages: n(r.CrawledPages),
    code_2xx: n(r.Code2xx), code_301: n(r.Code301), code_302: n(r.Code302),
    code_4xx: n(r.Code4xx), code_5xx: n(r.Code5xx),
    blocked_robots: n(r.BlockedByRobotsTxt), crawl_errors: n(r.CrawlErrors),
    dns_failures: n(r.DnsFailures), connection_timeout: n(r.ConnectionTimeout),
    contains_malware: n(r.ContainsMalware), in_links: n(r.InLinks), all_other_codes: n(r.AllOtherCodes),
    updated_at: new Date().toISOString(),
  })).filter((r) => r.date);
  if (mapped.length) await admin.from('bing_crawl_daily').upsert(mapped, { onConflict: 'workspace_id,site_url,date' });
  return mapped.length;
}
