/**
 * Brand mentions in citation pages: the daily catch-up scan.
 *
 * The cron picks live workspaces and each one is scanned in its own run, so no step grows with the
 * fleet, one workspace's error is retried on its own, and paused workspaces never cost a scrape.
 */

import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { CitationPageScanner } from '@/lib/ai-visibility/scraping-service/citation-page-scanner';
import { queryPipe } from '@/lib/tinybird/query';
import { isWorkspaceTrackable } from '@/lib/workspace/tracking';
import { fetchAllPages } from '@/lib/supabase/fetch-all';
import { utcDay } from '@/lib/dates/utc';

/** Workspace ids per sendEvent call; keeps each payload far under Inngest's request size limit. */
const FAN_OUT_CHUNK = 500;

export const brandMentionProcessor = inngest.createFunction(
  {
    id: 'brand-mention-processor',
    name: 'Brand Mentions in Citations (daily fan-out)',
    concurrency: { limit: 1 },
    retries: 3,
  },
  // Run daily at 2:15 AM UTC (staggered from sitemap at 2:00, metrics at 2:05)
  { cron: '15 2 * * *' },
  async ({ step }) => {
    const supabase = getSupabaseAdmin();

    // Live workspaces that have a brand to look for. Filtered in SQL by tracking_mode, the same
    // switch the billing gate (sync_workspace_tracking_for_billing) flips, so cancelled and paused
    // workspaces stop costing scrapes here as they do everywhere else.
    const workspaceIds = await step.run('find-live-workspaces', async () => {
      type Brand = { brand_name: string | null; brand_url: string | null };
      const rows = await fetchAllPages<{ id: string; brand_profiles: Brand | Brand[] | null }>(
        (from, to) => supabase
          .from('workspaces')
          .select('id, brand_profiles!inner(brand_name, brand_url)')
          .eq('tracking_mode', 'live')
          .order('id')
          .range(from, to) as any,
      );
      // brand_profiles is unique per workspace, so PostgREST embeds it as an object, not an array.
      // Both shapes are accepted so a schema change cannot turn this into an empty sweep.
      return rows
        .filter((w) => ([] as Brand[]).concat(w.brand_profiles ?? []).some((bp) => bp.brand_name && bp.brand_url))
        .map((w) => w.id);
    });

    if (workspaceIds.length === 0) return { workspaces: 0 };

    // Event ids carry the day, so a retried or re-run cron cannot queue the same scan twice.
    const day = utcDay();
    for (let i = 0; i < workspaceIds.length; i += FAN_OUT_CHUNK) {
      await step.sendEvent(
        `fan-out-${i}`,
        workspaceIds.slice(i, i + FAN_OUT_CHUNK).map((workspaceId) => ({
          name: 'brand-mentions/workspace.scan',
          data: { workspaceId },
          id: `brand-mentions-${workspaceId}-${day}`,
        })),
      );
    }

    return { workspaces: workspaceIds.length, day };
  }
);

/**
 * One workspace's catch-up scan. The scrape is global and deduped (fresh pages are skipped), so this
 * mostly scrapes genuinely new or stale URLs; the per-workspace mention pass is cheap.
 *
 * Concurrency 1: this is a daily background sweep with all night to finish, and every slot it holds
 * is one prompt tracking cannot use on a five-slot account.
 */
export const brandMentionWorkspaceScan = inngest.createFunction(
  {
    id: 'brand-mention-workspace-scan',
    name: 'Brand Mentions in Citations (one workspace)',
    concurrency: { limit: 1 },
    retries: 3,
  },
  { event: 'brand-mentions/workspace.scan' },
  async ({ event, step }) => {
    const { workspaceId } = event.data as { workspaceId: string };
    const supabase = getSupabaseAdmin();

    // Re-checked here: a workspace can be paused between the fan-out and this run.
    const live = await step.run('check-trackable', () => isWorkspaceTrackable(supabase, workspaceId));
    if (!live) return { workspaceId, skipped: 'tracking paused' };

    // last 7 days of citations (Tinybird citations_in_range is date-filtered on YYYY-MM-DD)
    const urls = await step.run('citation-urls', async () => {
      const dateFrom = utcDay(Date.now() - 7 * 86400000);
      const dateTo = utcDay();
      const cites = await queryPipe<{ url: string }>('citations_in_range', {
        workspace_id: workspaceId,
        date_from: dateFrom,
        date_to: dateTo,
        limit: 2000,
      });
      return [...new Set((cites ?? []).map((c) => c.url).filter(Boolean))];
    });

    if (urls.length === 0) return { workspaceId, processed: 0 };

    // Throws on failure so Inngest retries this workspace alone rather than skipping it.
    return step.run('scan-and-match', async () => {
      const scanner = new CitationPageScanner();
      const pageMap = await scanner.ensurePages(urls, workspaceId);
      const pages = [...pageMap.values()];
      const { checked, mentioned } = await scanner.computeWorkspaceMentions(workspaceId, pages);
      return { workspaceId, processed: pages.length, mentioned, mentionRows: checked };
    });
  }
);
