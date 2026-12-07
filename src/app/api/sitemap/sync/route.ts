import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { inngest } from '@/inngest/client';
import { SITEMAP_SYNC_EVENT } from '@/inngest/sitemap-processor';
import { verifySitemapJob, type SitemapSyncRequest } from '@/lib/sitemap/sync';
import { assertPublicUrl } from '@/lib/security/safe-fetch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/sitemap/sync  { jobId, sitemapConfigId, workspaceId }  -> { jobId }
 *
 * "Sync now" from the app: hands an already-queued job to the Inngest run (sitemap-sync-run).
 * The job must belong to the config and the config to the workspace. The sitemap URL and patterns
 * come from the stored config, not the request, and the URL must resolve to a public address
 * (checked again on every fetch).
 */
export const POST = route({
  body: z.object({
    jobId: z.string({ required_error: 'Missing required fields' }).min(1),
    sitemapConfigId: z.string({ required_error: 'Missing required fields' }).min(1),
  }),
}, async ({ body: { jobId, sitemapConfigId }, db, workspaceId }) => {
  if (!(await verifySitemapJob(db, jobId, sitemapConfigId, workspaceId))) {
    throw new RouteError(404, 'Sync job not found for this workspace');
  }
  const { data: cfg } = await db.from('sitemap_configs')
    .select('sitemap_url, include_patterns, exclude_patterns')
    .eq('id', sitemapConfigId).eq('workspace_id', workspaceId)
    .maybeSingle();
  if (!cfg?.sitemap_url) throw new RouteError(404, 'Sitemap not found for this workspace');

  await assertPublicUrl(cfg.sitemap_url).catch((e) => {
    throw new RouteError(400, e instanceof Error ? e.message : 'Sitemap URL is not allowed');
  });

  const data: SitemapSyncRequest = {
    jobId,
    sitemapUrl: cfg.sitemap_url,
    sitemapConfigId,
    workspaceId,
    includePatterns: cfg.include_patterns ?? [],
    excludePatterns: cfg.exclude_patterns ?? [],
    extractMetadata: true,
  };
  await inngest.send({ name: SITEMAP_SYNC_EVENT, data });
  return { jobId };
});
