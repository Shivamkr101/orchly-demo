/**
 * Helpers shared by the Integrations settings page, its provider drawers and the post-OAuth picker:
 * date formatting, the inline wait, and the browser-side reads and writes for sites and connections.
 */
import { providerOf } from '@/lib/integrations/providers';
import React from 'react';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { supabase } from '@/lib/supabase';
import { fromJson } from '@/lib/supabase/json';
import { messageOf } from '@/lib/errors';
import { Connection, CONNECTION_BROWSER_COLUMNS } from '@/lib/integration-service';
import { useWorkspaceStore } from '@/stores/workspace-store';

export const formatDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Unknown';
export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/* An inline wait: spinner and a sentence. */
export function Loading({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner /> {children}
    </div>
  );
}

export async function upsertPrimaryGscSite(workspaceId: string, siteUrl: string) {
  // Get the active Google Search Console connection for this workspace
  const { data: connection, error: connectionError } = await supabase
    .from('connections')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'google_search_console')
    .eq('is_active', true)
    .single();

  if (connectionError || !connection) {
    throw new Error('No active Google Search Console connection found');
  }

  // Delete any existing config for this workspace, then insert the new one
  // This ensures only one site per workspace (primary site)
  const { error: deleteError } = await supabase
    .from('gsc_site_configs')
    .delete()
    .eq('workspace_id', workspaceId);

  if (deleteError) throw deleteError;

  // Insert the new primary site configuration with connection_id
  const { error: insertError } = await supabase
    .from('gsc_site_configs')
    .insert({
      workspace_id: workspaceId,
      site_url: siteUrl,
      connection_id: connection.id
    });

  if (insertError) throw insertError;
}

export async function fetchGscSitesForWorkspace(workspaceId: string): Promise<string[]> {
  // Sites the workspace's active GSC connection can read; empty on any failure
  try {
    const resp = await fetch(`/api/integrations/gsc/sites?workspaceId=${encodeURIComponent(workspaceId)}`);
    if (!resp.ok) return [];
    const js = (await resp.json()) as { data?: { siteEntry?: { siteUrl: string }[] } } | null;
    return (js?.data?.siteEntry || []).map((s) => s.siteUrl);
  } catch { return []; }
}

export async function fetchBingSitesForWorkspace(workspaceSlug: string): Promise<string[]> {
  try {
    const resp = await fetch(`/api/organic/bing/sites?workspace=${workspaceSlug}`);
    if (!resp.ok) return [];
    const js = (await resp.json()) as { sites?: { url?: string }[] } | null;
    return (js?.sites || []).map((s) => s.url).filter((url): url is string => !!url);
  } catch { return []; }
}

/** The saved GSC site for a workspace, if one was picked. */
export async function fetchSavedGscSite(workspaceId: string): Promise<string | null> {
  const { data } = await supabase
    .from('gsc_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return data?.site_url ?? null;
}

/** Every connection in the workspace, newest first, with config parsed. */
export async function fetchConnections(workspaceId: string): Promise<Connection[]> {
  const { data, error } = await supabase
    .from('connections')
    .select(CONNECTION_BROWSER_COLUMNS)
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []).map((row) => ({
    ...row,
    config: fromJson<Record<string, unknown>>(row.config),
  }));
}

/** Active connections for one provider, used to verify an OAuth round trip created one. */
export async function fetchActiveConnections(workspaceId: string, provider: string) {
  const { data } = await supabase
    .from('connections')
    .select(CONNECTION_BROWSER_COLUMNS)
    .eq('workspace_id', workspaceId)
    .eq('provider', provider)
    .eq('is_active', true);
  return data;
}

/**
 * Whether GSC and Bing have a site picked, and when Search Console last synced. These live in their
 * own tables, not on the connection. A count that errors comes back null (unknown).
 */
export async function fetchSetupState(workspaceId: string) {
  const [gsc, bing, synced] = await Promise.all([
    supabase.from('gsc_site_configs').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId),
    supabase.from('bing_site_configs').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId),
    supabase.from('gsc_sync_status').select('last_successful_sync').eq('workspace_id', workspaceId)
      .not('last_successful_sync', 'is', null).order('last_successful_sync', { ascending: false }).limit(1),
  ]);
  return {
    hasGscSite: gsc.error ? null : (gsc.count ?? 0) > 0,
    hasBingSite: bing.error ? null : (bing.count ?? 0) > 0,
    gscLastSynced: synced.data?.[0]?.last_successful_sync ?? null,
  };
}

/** Save the chosen GA4 property on the connection and start its sync status row. */
export async function saveGa4Property(args: {
  connectionId: string;
  workspaceId: string;
  baseConfig: Record<string, unknown>;
  propertyId: string;
  property?: { propertyName?: string; measurementId?: string; websiteUrl?: string };
}) {
  const { connectionId, workspaceId, baseConfig, propertyId, property } = args;
  const updatedConfig = {
    ...baseConfig,
    property_id: propertyId,
    property_name: property?.propertyName,
    measurement_id: property?.measurementId,
    website_url: property?.websiteUrl
  };
  const { error: updateError } = await supabase
    .from('connections')
    .update({ config: updatedConfig })
    .eq('id', connectionId);

  if (updateError) throw updateError;

  // Initialize sync status
  await supabase
    .from('ga_sync_status')
    .upsert({
      workspace_id: workspaceId,
      property_id: propertyId,
      connection_id: connectionId,
      auto_sync_enabled: true,
      sync_status: 'pending'
    }, {
      onConflict: 'workspace_id,property_id'
    });
}

/** The stored config of one connection. */
export async function fetchConnectionConfig(connectionId: string) {
  const { data: conn } = await supabase.from('connections').select('config').eq('id', connectionId).single();
  return fromJson<Record<string, unknown>>(conn?.config) || {};
}

/** One connection's browser-visible columns. */
export async function fetchConnection(connectionId: string) {
  const { data } = await supabase
    .from('connections')
    .select(CONNECTION_BROWSER_COLUMNS)
    .eq('id', connectionId)
    .single();
  return data;
}

export async function deleteConnection(connectionId: string) {
  const { error } = await supabase
    .from('connections')
    .delete()
    .eq('id', connectionId);
  if (error) throw error;
}

const OAUTH_RETURN_KEY = 'orchly_oauth_return';

/**
 * Remember where an OAuth flow started, so the callback brings the person back there: a reconnect
 * started from a chat card returns to the chat, not to Settings. Same-origin sessionStorage, so the
 * signed OAuth state the edge function owns is untouched. Ten minutes, then it is ignored.
 */
export function rememberOAuthReturn(opts: { reconnect?: boolean } = {}): void {
  try {
    sessionStorage.setItem(OAUTH_RETURN_KEY, JSON.stringify({ path: window.location.pathname + window.location.search, at: Date.now(), reconnect: !!opts.reconnect }));
  } catch { /* storage blocked: the callback falls back to Settings */ }
}

/** The path an OAuth flow started from, once, if it was recent, and whether it was a reconnect. */
export function takeOAuthReturn(): { path: string; reconnect: boolean } | null {
  try {
    const raw = sessionStorage.getItem(OAUTH_RETURN_KEY);
    sessionStorage.removeItem(OAUTH_RETURN_KEY);
    const v = raw ? (JSON.parse(raw) as { path?: string; at?: number; reconnect?: boolean }) : null;
    if (!v?.path || !v.path.startsWith('/') || v.path.startsWith('//') || Date.now() - (v.at ?? 0) > 10 * 60_000) return null;
    return { path: v.path, reconnect: !!v.reconnect };
  } catch {
    return null;
  }
}

/** Starts connecting an OAuth integration (api/integrations/oauth/start) and returns the provider's sign-in URL. */
export async function oauthAuthUrl(input: { provider: string; workspaceId: string; onboarding?: boolean; onboardingStep?: string }): Promise<string> {
  const res = await fetch('/api/integrations/oauth/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as { authUrl?: string; error?: string };
  if (!res.ok || !data.authUrl) throw new Error(data.error || 'Could not start the connection.');
  return data.authUrl;
}

/**
 * Re-run OAuth for a provider. Needed when a stored grant can never work again: no refresh
 * token, a revoked grant, or a token issued before a required scope was added. Retrying the
 * property list in those cases can only ever fail, so the UI offers this instead.
 */
export async function startReconnect(providerId: string) {
  try {
    const ws = useWorkspaceStore.getState().currentWorkspace;
    // Apps with their own sign-in (the MCP servers) start it themselves.
    const reconnect = providerOf(providerId)?.reconnect;
    if (reconnect && ws?.id) return await reconnect(ws.id);
    if (!ws?.id) return;
    const authUrl = await oauthAuthUrl({ provider: providerId, workspaceId: ws.id });
    rememberOAuthReturn({ reconnect: true });
    window.location.href = authUrl;
  } catch (e) {
    toast.error('Error', { description: messageOf(e) || 'Could not start reconnection.' });
  }
}

/** The current access token, read without refreshing (undefined when signed out). */
export async function getAccessToken() {
  return (await supabase.auth.getSession()).data.session?.access_token;
}
