/**
 * Connection status for the Organic dashboard: booleans plus a `state` per source, because a zero can
 * mean no traffic, still pulling, never pulled, a dead connection or a stale cache. Sources store it
 * differently, so it is normalised here. `syncing` stays for older client bundles. Read live, never
 * cached: a connection made a minute ago must show at once.
 */
import { deriveSyncState, type SourceSync, type SyncStatusRow } from './sync-state';
import type { Db } from '@/lib/supabase/db';

export interface OrganicStatus {
  gsc: boolean;
  ga4: boolean;
  bing: boolean;
  state: { gsc: SourceSync; ga4: SourceSync; bing: SourceSync };
  syncing: { gsc: boolean; ga4: boolean; bing: boolean };
  syncError: { gsc: string | null; ga4: string | null; bing: string | null };
}

export async function readOrganicStatus(admin: Db, workspaceId: string): Promise<OrganicStatus> {
  /*
   * Whole rows, not counts, and the picking happens below in JS. The state we report has to describe
   * the SAME site the dashboard renders, and gscSite() picks the oldest-created site config. An
   * extra round trip to resolve that first would cost more than the handful of rows this returns.
   */
  const [gscSites, gaStatuses, { count: bingCount }, gscStatuses, bingSync] = await Promise.all([
    admin.from('gsc_site_configs').select('site_url,created_at').eq('workspace_id', workspaceId).order('created_at', { ascending: true }),
    admin.from('ga_sync_status').select('property_id,last_successful_sync,error_message,consecutive_failures,updated_at').eq('workspace_id', workspaceId).order('updated_at', { ascending: false }),
    admin.from('bing_site_configs').select('workspace_id', { count: 'exact', head: true }).eq('workspace_id', workspaceId),
    admin.from('gsc_sync_status').select('site_url,last_successful_sync,error_message,consecutive_failures').eq('workspace_id', workspaceId),
    admin.from('bing_sync_status').select('status,last_synced_at,error').eq('workspace_id', workspaceId).limit(1).maybeSingle(),
  ]);

  // The dashboard's site: oldest config, mirroring gscSite(). Reporting the WORST site instead
  // would put a "reconnect" banner over a perfectly healthy dashboard whenever a workspace has two.
  const primarySite = ((gscSites.data ?? []) as { site_url: string }[])[0]?.site_url ?? null;
  const gscSync = ((gscStatuses.data ?? []) as ({ site_url: string } & SyncStatusRow)[]).find((r) => r.site_url === primarySite) ?? null;
  // GA4 has one property per workspace in practice; most-recently-updated matches getGaConnection().
  const gaSync = ((gaStatuses.data ?? []) as SyncStatusRow[])[0] ?? null;
  const bing = bingSync.data as { last_synced_at?: string | null; error?: string | null } | null;

  const gscConnected = (gscSites.data ?? []).length > 0;
  const ga4Connected = (gaStatuses.data ?? []).length > 0;
  const bingConnected = (bingCount ?? 0) > 0;

  /*
   * Syncing = connected, but nothing has landed yet. Keyed off "has a successful sync ever happened",
   * not off the status string: a row can sit at 'completed' having only ever completed a no-op, and a
   * missing row right after connecting is the most common syncing case of all.
   */
  return {
    gsc: gscConnected,
    ga4: ga4Connected,
    bing: bingConnected,
    // Bing keeps its own column names and has no failure counter, so it can only ever report the two
    // states its bookkeeping supports. GSC and GA4 get the full derivation.
    state: {
      gsc: deriveSyncState(gscConnected, gscSync, 'Search Console'),
      ga4: deriveSyncState(ga4Connected, gaSync, 'Analytics'),
      bing: deriveSyncState(bingConnected, { last_successful_sync: bing?.last_synced_at ?? null, error_message: bing?.error ?? null }, 'Bing'),
    },
    syncing: {
      gsc: gscConnected && !gscSync?.last_successful_sync,
      ga4: ga4Connected && !gaSync?.last_successful_sync,
      bing: bingConnected && !bing?.last_synced_at,
    },
    // Surfaced so a stuck sync can say so instead of spinning forever.
    syncError: {
      gsc: gscSync?.error_message ?? null,
      ga4: gaSync?.error_message ?? null,
      bing: bing?.error ?? null,
    },
  };
}
