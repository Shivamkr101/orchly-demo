import type { Db } from '@/lib/supabase/db';
import { log } from '@/lib/log';
import { gscSiteMatchesBrand } from '@/lib/keywords/normalize';

/**
 * The workspace's Search Console property (gsc_site_configs, then the connection's config), or null
 * when it has none.
 *
 * A property that does not match the brand's own domain (connected by mistake, or while testing)
 * also returns null: recommendations built from another site's searches would name pages the brand
 * never published. Callers already treat null as "no Search Console" and fall back to the brand's
 * own pages.
 */
export async function resolveGscSiteUrl(db: Db, workspaceId: string): Promise<string | null> {
  const { data: cfg } = await db
    .from('gsc_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  let siteUrl = cfg?.site_url ?? null;

  if (!siteUrl) {
    const { data: conn } = await db
      .from('connections')
      .select('config')
      .eq('workspace_id', workspaceId)
      .eq('provider', 'google_search_console')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    const c = (conn?.config ?? {}) as { site_url?: string; siteUrl?: string };
    siteUrl = c.site_url ?? c.siteUrl ?? null;
  }
  if (!siteUrl) return null;

  const { data: brand } = await db
    .from('workspace_brands')
    .select('primary_domain')
    .eq('workspace_id', workspaceId)
    .eq('kind', 'own')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  const brandDomain = brand?.primary_domain ?? '';

  // No brand domain recorded means nothing to check against, so the property is accepted as it always
  // was. Breaking that would cost real workspaces their GSC detectors to guard a case we cannot see.
  if (!brandDomain) return siteUrl;

  if (!gscSiteMatchesBrand(siteUrl, brandDomain)) {
    log.warn('Search Console property does not match the brand domain; treating the workspace as having no GSC', {
      workspaceId, siteUrl, brandDomain,
    });
    return null;
  }
  return siteUrl;
}
