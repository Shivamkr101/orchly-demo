import { route, RouteError } from '@/lib/route';
import { getBingConnection, getBingAccessToken, listBingSitesOAuth } from '@/lib/bing/client';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

// Verified Bing sites for the workspace's connected account (used by the post-connect site picker).
export const GET = route({}, async ({ db, workspaceId }) => {
  const conn = await getBingConnection(db, workspaceId);
  if (!conn) throw new RouteError(400, 'Bing not connected');

  try {
    const token = await getBingAccessToken(db, conn);
    return { sites: await listBingSitesOAuth(token) };
  } catch (e) {
    log.warn('Bing site list failed', { workspace_id: workspaceId, error: errorMessage(e) });
    throw new RouteError(502, 'Could not list Bing sites');
  }
});
