/**
 * Sitemap sync: the daily scheduler, and the run that reads one sitemap into sitemap_urls.
 *
 * The run is the sitemap/sync.requested event, sent by the scheduler below and by
 * POST /api/sitemap/sync (the app's "sync now"), so the service role key never travels over HTTP.
 */

import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { filterTrackableWorkspaces } from '@/lib/workspace/tracking';
import { runSitemapSync, verifySitemapJob, type SitemapSyncRequest } from '@/lib/sitemap/sync';
import { log } from '@/lib/log';

export const SITEMAP_SYNC_EVENT = 'sitemap/sync.requested';

/**
 * One queued sync job, end to end. The job must belong to the config and the config to the
 * workspace, so ids in an event cannot write into another workspace's sitemap. A failed run marks
 * its job failed (complete_sitemap_sync_job) and is not retried, as the edge function never was:
 * the next scheduled sync is the retry.
 */
export const sitemapSyncRun = inngest.createFunction(
  {
    id: 'sitemap-sync-run',
    name: 'Sitemap Sync Run',
    retries: 0,
    concurrency: [{ key: 'event.data.sitemapConfigId', limit: 1 }, { limit: 5 }],
  },
  { event: SITEMAP_SYNC_EVENT },
  async ({ event, step }) => {
    const req = event.data as SitemapSyncRequest;
    const admin = getSupabaseAdmin();
    if (!req?.jobId || !req.sitemapUrl || !req.sitemapConfigId || !req.workspaceId) {
      return { skipped: 'missing fields' };
    }

    const owned = await step.run('verify-job', () => verifySitemapJob(admin, req.jobId, req.sitemapConfigId, req.workspaceId));
    if (!owned) return { skipped: 'job not found for this workspace' };

    const stats = await step.run('sync', () => runSitemapSync(admin, req));

    // What reads the sitemap: the content graph, and page text + embeddings into page_content.
    await step.sendEvent('sitemap-synced', [
      { name: 'pages/auto-add.sitemap-sync', data: { workspaceId: req.workspaceId } },
      { name: 'content-index/sync', data: { workspaceId: req.workspaceId } },
    ]);
    return { jobId: req.jobId, ...stats };
  },
);

/**
 * Scheduled Sitemap Sync Checker
 * Runs daily to check for sitemap configs that are due for sync
 */
export const sitemapSyncScheduler = inngest.createFunction(
  {
    id: 'sitemap-sync-scheduler',
    name: 'Scheduled Sitemap Sync Checker'
  },
  { cron: '0 2 * * *' }, // Run every day at 2 AM UTC
  async ({ step }) => {
    log.info('Checking for sitemaps due for sync');

    const supabase = getSupabaseAdmin();

    // Get all sitemap configs that are due for sync
    const dueConfigs = await step.run('find-due-configs', async () => {
      const { data, error } = await supabase
        .from('sitemap_configs')
        .select('id, sitemap_url, workspace_id, include_patterns, exclude_patterns')
        .eq('sync_enabled', true)
        .not('status', 'in', '("syncing","paused")')
        .or('next_sync_at.is.null,next_sync_at.lte.now()')
        .lt('consecutive_failures', 5);

      if (error) {
        void log.error('Fetching due sitemap configs failed', error);
        return [];
      }

      /*
       * Skip workspaces whose recurring tracking is off — cancelled, unpaid past the grace window,
       * or a demo. Sitemap sync crawls and stores pages on a daily cadence, so an unpaid workspace
       * kept costing money on every run. filterTrackableWorkspaces fails CLOSED, so a database
       * blip skips a cycle rather than fanning out across every paused workspace.
       */
      const trackable = new Set(
        await filterTrackableWorkspaces(supabase as any, (data ?? []).map((c: any) => c.workspace_id)),
      );
      const due = (data ?? []).filter((c: any) => trackable.has(c.workspace_id));

      log.info('Sitemap configs due for sync', { due: due.length, paused: (data?.length ?? 0) - due.length });
      return due;
    });

    // Queue a sync job for each due config
    for (const config of dueConfigs) {
      const jobId = await step.run(`queue-sync-${config.id}`, async () => {
        // Create sync job in database
        const { data: job, error: jobError } = await supabase.rpc('queue_sitemap_sync_job', {
          p_sitemap_config_id: config.id,
          p_job_type: 'full_sync',
          p_priority: 5
        });

        if (jobError) {
          void log.error('Queuing a sitemap sync failed', jobError, { config_id: config.id });
          return null;
        }

        return job as string;
      });
      if (!jobId) continue;
      await step.sendEvent(`sync-${config.id}`, {
        name: SITEMAP_SYNC_EVENT,
        data: {
          jobId,
          sitemapUrl: config.sitemap_url,
          sitemapConfigId: config.id,
          workspaceId: config.workspace_id,
          includePatterns: config.include_patterns || [],
          excludePatterns: config.exclude_patterns || [],
          extractMetadata: true,
        } satisfies SitemapSyncRequest,
      });
    }

    return {
      success: true,
      configsProcessed: dueConfigs.length
    };
  }
);

