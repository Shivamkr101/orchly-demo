/**
 * Bing search-performance sync (mirrors gsc-sync, simpler): Bing's stats endpoints return the full
 * trailing window in one call, so there's no per-day fan-out; just one run per connected site daily.
 */
import { inngest } from './client';
import { NonRetriableError } from 'inngest';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { getBingConnection, getBingAccessToken, bingStatsOAuth } from '@/lib/bing/client';
import { syncBingSite } from '@/lib/bing/ingest';
import { syncBingCrawlStats } from '@/lib/bing/crawl';
import { syncBingPages } from '@/lib/bing/pages';
import { syncEachBingSite, type BingSite } from '@/lib/bing/sync-sites';
import { filterTrackableWorkspaces } from '@/lib/workspace/tracking';
import { bumpDataVersion } from '@/lib/cache/redis-cache';
import { fetchAllPages } from '@/lib/supabase/fetch-all';
import { utcDay } from '@/lib/dates/utc';

const admin = getSupabaseAdmin;

/** One run per Bing site. The key is what makes the cron's fan-out idempotent per day. */
interface BingSiteSyncEvent {
  workspaceId: string;
  siteUrl: string;
}

export const bingDailySync = inngest.createFunction(
  { id: 'bing-daily-sync', name: 'Bing: daily sync (fan-out)', concurrency: { limit: 1 }, retries: 3 },
  /*
   * Two triggers: the daily cron, and an on-demand event so the Indexing tab can run it now. A
   * fresh connection otherwise shows an empty page until 06:00 UTC with no way to tell broken from
   * early. Same function either way, so there is one code path to keep correct.
   *
   * This function only decides WHICH sites; each site is synced by bingSiteSync in its own run, so
   * the run's length does not grow with the customer count and one slow site delays no other.
   */
  [{ cron: '0 6 * * *' }, { event: 'bing/sync.requested' }],
  async ({ event, step }) => {
    const db = admin();
    // An on-demand run is scoped to the workspace that asked; the cron sweeps everything.
    const onlyWorkspace = (event?.data as { workspaceId?: string } | undefined)?.workspaceId;

    const sites = await step.run('find-sites', async () => {
      const allSites = await fetchAllPages<BingSite>((from, to) => {
        let q = db.from('bing_site_configs').select('workspace_id, site_url').order('workspace_id').order('site_url');
        if (onlyWorkspace) q = q.eq('workspace_id', onlyWorkspace);
        return q.range(from, to);
      });
      if (!allSites.length) return [];
      // An explicit on-demand run is a user action and still allowed; the cron sweep is not.
      const trackable = new Set(
        onlyWorkspace
          ? [onlyWorkspace]
          : await filterTrackableWorkspaces(db as any, allSites.map((s) => s.workspace_id)),
      );
      return allSites.filter((s) => trackable.has(s.workspace_id));
    });
    if (!sites.length) return { queued: 0 };

    /*
     * The cron's events carry a per-day id, so a retried or duplicated cron tick cannot queue the
     * same site twice. An on-demand run does not: "Run now" twice is two deliberate requests.
     */
    const day = utcDay();
    await step.sendEvent(
      'fan-out-sites',
      sites.map((s) => ({
        name: 'bing/site.sync' as const,
        data: { workspaceId: s.workspace_id, siteUrl: s.site_url } satisfies BingSiteSyncEvent,
        ...(onlyWorkspace ? {} : { id: `bing-site-${day}-${s.workspace_id}-${s.site_url}` }),
      })),
    );
    return { queued: sites.length, onDemand: !!onlyWorkspace };
  },
);

/**
 * Sync one Bing site. Concurrency 1: a handful of daily sites with hours to finish, and every slot
 * held here is one prompt tracking cannot use on a five-slot account. The per-site steps and the
 * failure recording are the same as before (syncEachBingSite, see sync-sites.ts): a failure retries
 * this site alone and is then written to bing_sync_status, where the Organic view reads it.
 */
export const bingSiteSync = inngest.createFunction(
  { id: 'bing-site-sync', name: 'Bing: sync one site', concurrency: { limit: 1 }, retries: 3 },
  { event: 'bing/site.sync' },
  async ({ event, step, logger }) => {
    const { workspaceId, siteUrl } = event.data as BingSiteSyncEvent;
    const db = admin();
    const site: BingSite = { workspace_id: workspaceId, site_url: siteUrl };

    const upsertStatus = (s: BingSite, fields: Record<string, unknown>) =>
      db.from('bing_sync_status').upsert(
        { workspace_id: s.workspace_id, site_url: s.site_url, ...fields, updated_at: new Date().toISOString() },
        { onConflict: 'workspace_id,site_url' },
      );

    const result = await syncEachBingSite(
      [site],
      (s) =>
        step.run('sync-site', async () => {
          const conn = await getBingConnection(db, s.workspace_id);
          if (!conn?.oauth_data?.access_token) {
            // Fails loudly: skipping a config with no usable connection would read as healthy.
            throw new NonRetriableError('No active Bing connection for this site. Reconnect Bing Webmaster Tools (must reconnect).');
          }
          const token = await getBingAccessToken(db, conn);
          const getStats = (m: string) => bingStatsOAuth(m, token, s.site_url);
          const res = await syncBingSite(s.workspace_id, s.site_url, getStats);
          await syncBingCrawlStats(db, s.workspace_id, s.site_url, getStats); // crawl-health + index count → Postgres
          await syncBingPages(db, s.workspace_id, s.site_url, token); // per-URL index/crawl info → Postgres (bounded)
          await upsertStatus(s, { last_synced_at: new Date().toISOString(), status: 'ok', error: null });
          // Bing's Organic cards, tables and Indexing reads are cached under the 'organic' version.
          await bumpDataVersion(s.workspace_id, 'organic');
          return res;
        }),
      // last_synced_at is left alone: it stays the time of the last GOOD sync, which is what the
      // Organic view ages ("last updated on 25 Aug") and what error + age turn into "Reconnect".
      (s, message) =>
        step.run('record-failure', async () => {
          const { error } = await upsertStatus(s, { status: 'error', error: message });
          if (error) throw new Error(error.message);
        }),
    );

    if (result.failed.length) logger?.error(`[Bing] sync failed for ${siteUrl}`, result.failed);
    return { ...result, siteUrl };
  },
);
