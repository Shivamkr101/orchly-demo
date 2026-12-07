/**
 * Resolve per-workspace data-source identifiers (GSC site, GA4 property) from the
 * existing connections, so agent tools can read Tinybird without the agent knowing them.
 */
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import type { Json } from '@/types/database';

/** The first of `keys` that is a non-empty string in a connection's JSON config. */
function configString(config: Json | undefined, ...keys: string[]): string | null {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  for (const key of keys) {
    const value = config[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

/** The workspace's Google Search Console site URL (gsc_site_configs → connection fallback). */
export async function resolveGscSite(workspaceId: string): Promise<string | null> {
  const db = getSupabaseAdmin();

  const { data: cfg } = await db
    .from('gsc_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .limit(1)
    .maybeSingle();
  if (cfg?.site_url) return cfg.site_url;

  const { data: conn } = await db
    .from('connections')
    .select('config')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'google_search_console')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return configString(conn?.config, 'site_url', 'siteUrl');
}

/** The workspace's own canonical brand id (for AI-visibility pipes). */
export async function resolveOwnBrandId(workspaceId: string): Promise<string | null> {
  const db = getSupabaseAdmin();
  const { data } = await db.from('workspace_brands').select('id, kind').eq('workspace_id', workspaceId).in('kind', ['own', 'competitor']);
  const rows = data ?? [];
  // Own brand only. Returning an arbitrary tracked brand here made agent answers describe a
  // competitor as "us".
  return rows.find((b) => b.kind === 'own')?.id ?? null;
}

/** The workspace's GA4 property id (connections.config.property_id). */
export async function resolveGa4Property(workspaceId: string): Promise<string | null> {
  const db = getSupabaseAdmin();
  const { data: conn } = await db
    .from('connections')
    .select('config')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'google_analytics')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return configString(conn?.config, 'property_id');
}
