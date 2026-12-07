import type { Db } from '@/lib/supabase/db'

/**
 * Which features a workspace has set up (docs/platform/ui-conventions.md).
 *
 * A feature the plan includes but the workspace has not configured shows its setup card instead of
 * empty dashboards. Each feature's rule is its OWN source of truth, read here in one parallel batch so
 * the whole app asks once:
 *
 *   shopping     a catalog is imported
 *   ai_traffic   a tracking method is chosen AND usable: the same rule as
 *                /api/ai-traffic/integrations/status (GA needs a property; WordPress a connected plugin)
 *   site_health  a site is under audit
 *
 * To gate a new feature: add it to SETUP_FEATURES, give it a rule below, and wrap its page in
 * <SetupGate>.
 */

export const SETUP_FEATURES = ['shopping', 'ai_traffic', 'site_health'] as const;
export type SetupFeature = (typeof SETUP_FEATURES)[number];

export type SetupStatus = Record<SetupFeature, boolean>;

export async function readSetupStatus(db: Db, workspaceId: string): Promise<SetupStatus> {
  const [ws, catalog, sites, conns] = await Promise.all([
    db.from('workspaces').select('ai_traffic_method').eq('id', workspaceId).maybeSingle(),
    db.from('shopping_catalog_products').select('id').eq('workspace_id', workspaceId).eq('is_active', true).limit(1),
    db.from('site_health_sites').select('id').eq('workspace_id', workspaceId).limit(1),
    db.from('connections').select('provider, provider_category, config').eq('workspace_id', workspaceId).eq('is_active', true),
  ]);
  const method = ws.data?.ai_traffic_method ?? null;
  const connections = (conns.data ?? []).map((c) => ({
    ...c,
    config: (c.config && typeof c.config === 'object' && !Array.isArray(c.config) ? c.config : {}) as { property_id?: string; status?: string },
  }));

  let aiTraffic = false;
  if (method === 'google_analytics') {
    aiTraffic = connections.some((c) => c.provider === 'google_analytics' && !!c.config?.property_id);
  } else if (method === 'wordpress') {
    aiTraffic = connections.some((c) => c.provider === 'wordpress' && c.provider_category === 'plugin' && c.config?.status === 'connected');
  } else if (method) {
    aiTraffic = connections.some((c) => c.provider === method);
  }

  return {
    shopping: (catalog.data ?? []).length > 0,
    ai_traffic: aiTraffic,
    site_health: (sites.data ?? []).length > 0,
  };
}
