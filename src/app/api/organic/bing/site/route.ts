import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { getBingConnection } from '@/lib/bing/client';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';

export const dynamic = 'force-dynamic';

// The currently selected Bing property, so the settings drawer can show what is saved rather
// than presenting an empty picker over an already-configured connection.
export const GET = route({}, async ({ db, workspaceId }) => {
  const { data, error } = await db
    .from('bing_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (error) throw error;
  return { site_url: data?.site_url ?? null };
});

// Choose the primary Bing property for the workspace (one active site, like GSC's site config).
export const POST = route({
  body: z.object({ site_url: z.unknown() }),
}, async ({ body, db, workspaceId }) => {
  const site_url = body.site_url;
  if (!site_url || typeof site_url !== 'string') throw new RouteError(400, 'site_url is required');

  const conn = await getBingConnection(db, workspaceId);
  await db.from('bing_site_configs').delete().eq('workspace_id', workspaceId);
  const { error } = await db.from('bing_site_configs').insert({
    workspace_id: workspaceId,
    site_url,
    connection_id: conn?.id ?? null,
  });
  if (error) throw error;
  await invalidateWorkspaceContext(workspaceId); // the Bing site is part of the cached context

  return { ok: true, site_url };
});
