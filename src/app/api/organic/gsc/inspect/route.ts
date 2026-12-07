import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { gscSite } from '@/lib/gsc/dashboard';
import { getGscConnection } from '@/lib/gsc/client';
import { inspectUrl, InspectionQuotaError } from '@/lib/gsc/inspection';
import { bumpIndexingVersion } from '@/lib/gsc/indexing-read';

export const dynamic = 'force-dynamic';

// On-demand single-URL inspection (synchronous, so the UI gets the fresh result immediately).
export const POST = route({
  body: z.object({ url: z.string().optional().catch(undefined) }),
}, async ({ req, body, ws, db, workspaceId }) => {
  const siteUrl = await gscSite(ws, req.nextUrl.searchParams);
  const url = body.url?.trim();
  if (!url) throw new RouteError(400, 'url required');

  const connection = await getGscConnection(db, workspaceId);
  if (!connection) throw new RouteError(400, 'No active GSC connection');

  try {
    const row = await inspectUrl(db, connection, siteUrl, url);
    await db.from('gsc_pages').upsert({
      workspace_id: workspaceId, site_url: siteUrl, page_url: url,
      ...row, last_inspected_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }, { onConflict: 'workspace_id,page_url' });
    // The Indexing tab is cached until results change; this is one.
    await bumpIndexingVersion(workspaceId);
    return { ok: true, page_url: url, ...row };
  } catch (e) {
    if (e instanceof InspectionQuotaError) throw new RouteError(429, 'Daily inspection quota reached. Try again tomorrow.');
    throw e;
  }
});
