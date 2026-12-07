import { route } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { bingSite } from '../_ctx';
import { utcDay } from '@/lib/dates/utc';

export const dynamic = 'force-dynamic';

const COLUMNS = 'date, in_index, crawled_pages, code_2xx, code_301, code_302, code_4xx, code_5xx, blocked_robots, crawl_errors, dns_failures, all_other_codes';

/** Bing index coverage + crawl-health daily series (bing_crawl_daily). ?range=30d|90d. Cached until the next Bing sync. */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const siteUrl = await time('site', bingSite(ws));
  const days = req.nextUrl.searchParams.get('range') === '90d' ? 90 : 30;
  const from = utcDay(Date.now() - days * 86400000);

  return time('view', withViewCache({
    workspaceId,
    domain: 'organic',
    view: 'bing-indexing:v1',
    params: { site: siteUrl, from },
    isEmpty: (v) => !v.series.length,
    compute: async () => {
      const { data, error } = await db.from('bing_crawl_daily').select(COLUMNS)
        .eq('workspace_id', workspaceId).eq('site_url', siteUrl).gte('date', from)
        .order('date', { ascending: true });
      if (error) throw new Error(`bing indexing: ${error.message}`);
      const series = (data ?? []) as unknown as Record<string, unknown>[];
      return { latest: series.length ? series[series.length - 1] : null, series };
    },
  }));
});
