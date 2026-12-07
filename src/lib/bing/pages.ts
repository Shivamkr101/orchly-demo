/**
 * Per-URL Bing index/crawl info (GetUrlInfo) → Postgres bing_pages, fed from the shared sitemap_urls
 * (same URL feed GSC inspection uses). Bounded per run (GetUrlInfo is one call per URL), prioritizing
 * never-inspected then oldest, so a large site fills in over successive daily runs.
 */
import type { Db } from '@/lib/supabase/db';
import type { TablesInsert } from '@/types/database';
import { getBingUrlInfoOAuth } from './client';

const aspToIso = (s?: string | null): string | null => {
  if (!s) return null;
  const m = /\/Date\((\d+)/.exec(s);
  return m ? new Date(Number(m[1])).toISOString() : null;
};
const int = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

export async function syncBingPages(
  admin: Db, workspaceId: string, siteUrl: string, token: string, cap = 120,
): Promise<number> {
  const { data: feed } = await admin
    .from('sitemap_urls').select('url').eq('workspace_id', workspaceId).eq('is_active', true).limit(50000);
  const urls = Array.from(new Set((feed ?? []).map((r) => String(r.url)).filter((u) => u && u !== 'null')));
  if (!urls.length) return 0;

  // Prioritize never-inspected, then the ones inspected longest ago.
  const { data: existing } = await admin
    .from('bing_pages').select('page_url, last_inspected_at').eq('workspace_id', workspaceId).eq('site_url', siteUrl);
  const lastByUrl = new Map<string, number>((existing ?? []).map((r) => [r.page_url, r.last_inspected_at ? new Date(r.last_inspected_at).getTime() : 0]));
  const targets = urls
    .map((u) => ({ u, last: lastByUrl.has(u) ? (lastByUrl.get(u) as number) : 0 }))
    .sort((a, b) => a.last - b.last)
    .slice(0, cap)
    .map((x) => x.u);

  const now = new Date().toISOString();
  const rows: TablesInsert<'bing_pages'>[] = [];
  // Small concurrency so ~120 inspections finish within a step's budget.
  for (let i = 0; i < targets.length; i += 12) {
    const batch = targets.slice(i, i + 12);
    const results = await Promise.all(batch.map(async (u) => {
      try {
        const info = await getBingUrlInfoOAuth(token, siteUrl, u);
        return {
          workspace_id: workspaceId, site_url: siteUrl, page_url: u,
          is_page: !!info.IsPage, http_status: int(info.HttpStatus),
          last_crawled_at: aspToIso(info.LastCrawledDate), discovery_date: aspToIso(info.DiscoveryDate),
          document_size: int(info.DocumentSize), anchor_count: int(info.AnchorCount),
          total_child_url_count: int(info.TotalChildUrlCount), last_inspected_at: now, updated_at: now,
        };
      } catch {
        // One URL failing to inspect is retried on a later run; the rest of the batch still lands.
        return null;
      }
    }));
    for (const r of results) if (r) rows.push(r);
  }
  if (rows.length) await admin.from('bing_pages').upsert(rows, { onConflict: 'workspace_id,site_url,page_url' });
  return rows.length;
}
