/**
 * Server helpers for the GA4 dashboard API routes: property resolution, and filter
 * parsing that decides facts-vs-totals (cube vs exact breakdowns). Reuses the GSC auth/period helpers.
 *
 * Security: workspace_id + property_id passed to Tinybird are ALWAYS resolved server-side from the
 * authenticated workspace, never trusted from the client.
 */
import { refreshContext } from '@/lib/gsc/dashboard';
import { shouldRecheck, type WorkspaceContext } from '@/lib/workspace-context';
import { RouteError } from '@/lib/route/error';
import { GA_PROVIDER } from './client';

/** The GA4 property a dashboard read is for: ?property_id= if the workspace has it connected, else its own. */
export async function gaProperty(ws: WorkspaceContext, sp: URLSearchParams): Promise<string> {
  const override = sp.get('property_id');
  if (override) {
    // The override reaches Tinybird as a filter, so an unchecked value would read another tenant's property.
    if (override !== ws.gaPropertyId) {
      if (!/^\d+$/.test(override)) throw new RouteError(400, 'Invalid property_id');
      const { data: owned } = await ws.admin
        .from('connections')
        .select('id')
        .eq('workspace_id', ws.workspaceId)
        .eq('provider', GA_PROVIDER)
        .eq('config->>property_id', override)
        .limit(1)
        .maybeSingle();
      if (!owned) throw new RouteError(404, 'Google Analytics property not found');
    }
    return override;
  }
  const property = ws.gaPropertyId ?? (shouldRecheck(ws) ? (await refreshContext(ws)).gaPropertyId : null);
  if (!property) throw new RouteError(404, 'No Google Analytics property configured');
  return property;
}

export type GaPipeParams = Record<string, string | number | string[] | undefined>;

/**
 * Parse the shared GA4 filter set. `crossFilterActive` true means a dimension predicate is in play, so the
 * route must read the sliceable cube (facts) instead of the exact breakdowns/totals.
 */
export function parseGaFilters(sp: URLSearchParams): { params: GaPipeParams; crossFilterActive: boolean } {
  const params: GaPipeParams = {};
  const arr = (k: string) => { const v = sp.get(k); if (v) params[k] = v.split(',').filter(Boolean); };
  arr('country'); arr('device'); arr('channel'); arr('medium'); arr('source_in');

  const str = (k: string) => { const v = sp.get(k); if (v) params[k] = v; };
  str('source_eq'); str('source_contains'); str('page_eq'); str('page_contains');

  const crossFilterActive = Object.keys(params).length > 0;
  return { params, crossFilterActive };
}
