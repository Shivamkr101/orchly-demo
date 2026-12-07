import { refreshContext } from '@/lib/gsc/dashboard';
import { shouldRecheck, type WorkspaceContext } from '@/lib/workspace-context';
import { RouteError } from '@/lib/route';

/**
 * The workspace's primary Bing site, for reads that only need Tinybird (not the Bing token). It comes
 * with the cached workspace context, so this is no extra lookup.
 */
export async function bingSite(ws: WorkspaceContext): Promise<string> {
  const site = ws.bingSiteUrl ?? (shouldRecheck(ws) ? (await refreshContext(ws)).bingSiteUrl : null);
  if (!site) throw new RouteError(404, 'No Bing site configured');
  return site;
}
