import { route, RouteError } from '@/lib/route';
import { getActiveGscToken, getGscConnection, refreshGscToken } from '@/lib/gsc/client';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** A token Google will not renew means the person must reconnect: say so instead of a bare 500. */
function reconnect(e: unknown): never {
  const status = (e as { status?: unknown })?.status;
  if ((status === 401 || status === 403) && e instanceof Error) throw new RouteError(status, e.message);
  throw e;
}

/**
 * GET /api/integrations/gsc/sites?workspaceId=...  -> { data: { siteEntry: [{ siteUrl, permissionLevel }] } }
 *
 * The Search Console properties the workspace's active GSC connection can read, for the site
 * picker. Tokens never leave the server.
 */
export const GET = route({}, async ({ db, workspaceId }) => {
  const connection = await getGscConnection(db, workspaceId);
  if (!connection) throw new RouteError(404, 'Google Search Console connection not found or inactive');

  const list = (token: string) =>
    fetch('https://www.googleapis.com/webmasters/v3/sites', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });

  let res = await list(await getActiveGscToken(db, connection).catch(reconnect));
  // A token revoked or rotated before its expiry: refresh once and retry.
  if (res.status === 401) res = await list(await refreshGscToken(db, connection).catch(reconnect));
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    void log.error('Google listSites failed', undefined, { status: res.status, detail });
    throw new RouteError(res.status === 401 || res.status === 403 ? res.status : 502, `Failed to list sites: ${res.status}`);
  }
  return { data: await res.json() };
});
