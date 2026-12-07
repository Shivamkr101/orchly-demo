/**
 * Server helper for the combined GSC + GA4 dashboard routes: resolves (optionally) the GSC site and the
 * GA4 property. Either platform may be absent; the routes degrade gracefully. workspace_id /
 * site_url / property_id are always resolved server-side from the authenticated workspace.
 */
import { refreshContext } from '@/lib/gsc/dashboard';
import { shouldRecheck, type WorkspaceContext } from '@/lib/workspace-context';

/** The workspace's GSC site and GA4 property, either of which may be absent. */
export async function combinedSources(ws: WorkspaceContext): Promise<{ siteUrl: string | null; propertyId: string | null }> {
  const ctx = (!ws.gscSiteUrl || !ws.gaPropertyId) && shouldRecheck(ws) ? await refreshContext(ws) : ws;
  return { siteUrl: ctx.gscSiteUrl, propertyId: ctx.gaPropertyId };
}

/** Parse the shared combined filter set from the query string. */
export function parseCombinedFilters(sp: URLSearchParams) {
  const country = sp.get('country')?.split(',').filter(Boolean) ?? [];
  const device = sp.get('device')?.split(',').filter(Boolean) ?? [];
  const channel = sp.get('channel')?.split(',').filter(Boolean) ?? [];
  const pageContains = sp.get('page_contains') || undefined;
  const sourceIn = sp.get('source_in')?.split(',').filter(Boolean) ?? [];
  const sourceEq = sp.get('source_eq') || undefined;
  const sourceContains = sp.get('source_contains') || undefined;
  return { country, device, channel, pageContains, sourceIn, sourceEq, sourceContains };
}
