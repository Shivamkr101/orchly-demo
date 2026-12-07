import { ArrowPathIcon, CalendarIcon, CircleStackIcon, DocumentTextIcon, GlobeAltIcon, KeyIcon } from '@heroicons/react/24/outline'
import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast'
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Section } from '@/components/ui/section';
import {
  DetailsTable, IntegrationAside, IntegrationColumns, IntegrationHeader, IntegrationHero, type DetailRow, type HeroPrompt,
} from '@/components/integrations/IntegrationDetail';
import { aboutOf, listProviders, providerOf, type IntegrationProvider } from '@/lib/integrations/providers';
import type { Connection } from '@/lib/integration-service';
import { fromJson } from '@/lib/supabase/json';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { isSetupIncomplete, setupIncompleteLabel } from '@/lib/integrations/google-setup';
import { Skeleton } from '@/components/ui/skeleton';
import { WordPressConnectCard, type WordPressConnectionStatus } from '@/components/integrations/WordPressConnectCard';
import { SettingsRow, SettingsView } from './SettingsLayout';
import { FinishGoogleSetupModal } from './integrations/FinishGoogleSetupModal';
import { IntegrationForm } from './integrations/IntegrationForm';
import { integrationDetailSlot, integrationsPageSlot } from './integrations/slots';
import {
  deleteConnection, fetchActiveConnections, fetchConnections, fetchGscSitesForWorkspace, fetchSavedGscSite, fetchSetupState,
  formatDate, formatDateTime, getAccessToken, startReconnect, upsertPrimaryGscSite,
} from './integrations/shared';
import posthog from 'posthog-js';

/** The config fields this page displays; each provider stores a different subset. */
interface ConnectionDetails {
  site_name?: string;
  site_url?: string;
  project_url?: string;
  project_id?: string;
  dataset?: string;
  document_type?: string;
  property_id?: string;
  property_name?: string;
}

interface IntegrationsSettingsProps {
  workspaceId: string;
  /**
   * Only the drawer, opened on one provider: what a connect card in the chat opens, so connecting
   * from a conversation is the same drawer as Settings, Integrations. `onClose` runs when it closes,
   * `connected` true when a connection was saved.
   */
  drawerOnly?: { providerId: string; onClose: (connected: boolean) => void };
}

/* The page's hero: one ask each from a few apps, to show the range of what connecting unlocks. */
function heroPrompts(): HeroPrompt[] {
  return ['slack', 'google_search_console', 'wordpress'].flatMap((id) => {
    const provider = providerOf(id);
    const text = provider?.about?.examples[0];
    return provider && text ? [{ logo: provider.logo, name: provider.name, text }] : [];
  });
}

export default function IntegrationsSettings({ workspaceId, drawerOnly }: IntegrationsSettingsProps) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showDrawer, setShowDrawer] = useState(!!drawerOnly);
  const [selectedProvider, setSelectedProvider] = useState<IntegrationProvider | null>(
    drawerOnly ? providerOf(drawerOnly.providerId) ?? null : null,
  );
  const [editingConnection, setEditingConnection] = useState<Connection | null>(null);
  const confirm = useConfirm();
  const [setupModal, setSetupModal] = useState<{ provider: string; connectionId: string } | null>(null);
  // GSC and Bing keep their chosen site in their own tables, not on the connection, so
  // "is setup finished?" needs these extra lookups. null = still loading (don't warn yet).
  const [hasGscSite, setHasGscSite] = useState<boolean | null>(null);
  const [hasBingSite, setHasBingSite] = useState<boolean | null>(null);
  // Shown in the drawer's details: when Search Console last synced.
  const [gscLastSynced, setGscLastSynced] = useState<string | null>(null);

  /**
   * Re-read the per-provider site choices. Called on mount and again whenever a site is picked:
   * the row's "Action required" badge is derived from these tables, and reloading `connections`
   * alone left it stale until a manual page refresh (the connection row itself never changes).
   */
  const refreshSetupState = useCallback(async () => {
    if (!workspaceId) return;
    const state = await fetchSetupState(workspaceId);
    setHasGscSite(state.hasGscSite);
    setHasBingSite(state.hasBingSite);
    setGscLastSynced(state.gscLastSynced);
  }, [workspaceId]);

  useEffect(() => {
    void refreshSetupState();
  }, [refreshSetupState, connections.length]);

  const { currentWorkspace } = useWorkspaceStore();

  /*
   * WordPress row status comes from the plugin route, not from `connections`: a row exists as soon
   * as a key is generated, long before the plugin has connected with it. null = still loading.
   */
  const [wpStatus, setWpStatus] = useState<WordPressConnectionStatus | 'none' | null>(null);
  const [wpConnectionId, setWpConnectionId] = useState<string | null>(null);
  const loadWordPressStatus = useCallback(async () => {
    const slug = currentWorkspace?.slug;
    if (!slug) return;
    try {
      const res = await fetch(`/api/plugins/wordpress?workspaceSlug=${encodeURIComponent(slug)}`);
      if (!res.ok) { setWpStatus('none'); return; }
      const data = await res.json();
      setWpStatus(data.connection?.status ?? 'none');
      setWpConnectionId(data.connection?.id ?? null);
    } catch {
      setWpStatus('none');
    }
  }, [currentWorkspace?.slug]);
  useEffect(() => { void loadWordPressStatus(); }, [loadWordPressStatus]);

  const providers = listProviders();

  useEffect(() => {
    loadConnections();
    
    // Check if we just returned from OAuth redirect
    const urlParams = new URLSearchParams(window.location.search);
    const oauthSuccess = urlParams.get('oauth_success');
    const oauthProvider = urlParams.get('provider');
    
    if (oauthSuccess === 'true' && oauthProvider) {
      // Verify the connection was created
      setTimeout(async () => {
        try {
          await loadConnections();
          
          const newConnections = await fetchActiveConnections(workspaceId, oauthProvider);
          
          if (newConnections && newConnections.length > 0) {
            const conn = newConnections[0];
            // GSC/GA4 need a property/site picked before they sync, so force a non-dismissible picker now,
            // unless GA4 already has a property saved (re-connect).
            const needsConfig = oauthProvider === 'google_search_console' || oauthProvider === 'google_analytics' || oauthProvider === 'bing_webmaster_tools';
            const alreadyConfigured = oauthProvider === 'google_analytics' && !!fromJson<ConnectionDetails>(conn.config)?.property_id;
            toast('Connected!', { description: needsConfig && !alreadyConfigured
                ? `Connected to ${oauthProvider === 'bing_webmaster_tools' ? 'Bing' : 'Google'}. Select your ${oauthProvider === 'google_analytics' ? 'property' : 'site'} to finish setup.`
                : `Successfully connected to ${oauthProvider}` });
            if (needsConfig && !alreadyConfigured) {
              setSetupModal({ provider: oauthProvider, connectionId: conn.id });
            }
          } else {
            toast.error("Connection Failed", { description: `OAuth completed but failed to create ${oauthProvider} connection. Please try again.` });
          }
        } catch (error) {
          posthog.captureException(error, { source: 'integrations-oauth-return' });
        }
        
        // Clean up URL params
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      }, 1000);
    }
  }, [workspaceId]);

  const loadConnections = async () => {
    try {
      setConnections(await fetchConnections(workspaceId));
    } catch {
      toast.error("Error", { description: "Failed to load integrations" });
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Every save happens on the server (/api/integrations/connections, the Webflow token route, the
   * GA4 picker), which encrypts credentials; the drawer only hands back the saved id to reload.
   */
  const handleSaveConnection = async (_saved: { id: string }) => {
    setShowDrawer(false);
    setSelectedProvider(null);
    setEditingConnection(null);
    await loadConnections();
    toast('Success', { description: 'Integration connected successfully' });
    drawerOnly?.onClose(true);
  };

  const handleDeleteConnection = async (deletingConnection: Connection) => {
    const ok = await confirm({
      title: 'Delete integration?',
      description: 'Are you sure you want to delete this integration? This action cannot be undone.',
    });
    if (!ok) return;

    try {
      // Revoke the OAuth grant first. A failed revoke leaves the grant at the provider, but deleting
      // the row below still disconnects it here, so neither outcome stops the deletion.
      try {
        await fetch('/api/oauth/revoke', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${(await getAccessToken())}`,
          },
          body: JSON.stringify({
            connectionId: deletingConnection.id,
          }),
        });

      } catch {
        // See above: carry on with the deletion.
      }

      // Delete the connection from our database
      await deleteConnection(deletingConnection.id);
      toast("Success", { description: "Integration deleted successfully" });
      setShowDrawer(false);
      setSelectedProvider(null);
      setEditingConnection(null);
      loadConnections();
    } catch {
      toast.error("Error", { description: "Failed to delete integration" });
    }
  };

  const openDrawer = (provider: IntegrationProvider, connection?: Connection) => {
    setSelectedProvider(provider);
    setEditingConnection(connection || null);
    setShowDrawer(true);
  };

  // GSC site configuration state
  const [gscSites, setGscSites] = useState<string[]>([]);
  /* The drawer asks the account for its sites; until it answers, an empty list is not "none". */
  const [gscSitesLoading, setGscSitesLoading] = useState(true);
  const [selectedGscSite, setSelectedGscSite] = useState<string>('');
  const [savedGscSite, setSavedGscSite] = useState<string>('');
  const gscConnection = connections.find(c => c.provider === 'google_search_console' && c.is_active);

  useEffect(() => {
    const loadSites = async () => {
      if (gscConnection) {
        setGscSitesLoading(true);
        const sites = await fetchGscSitesForWorkspace(workspaceId).finally(() => setGscSitesLoading(false));
        setGscSites(sites);
        // Load existing config row
        const saved = await fetchSavedGscSite(workspaceId);
        if (saved) { setSelectedGscSite(saved); setSavedGscSite(saved); }
      } else {
        setGscSites([]);
        setGscSitesLoading(false);
      }
    };
    loadSites();
  }, [workspaceId, gscConnection?.id]);

  const formProps = selectedProvider && {
    provider: selectedProvider,
    workspaceId,
    existingConnection: editingConnection || undefined,
    onSave: handleSaveConnection,
    onCancel: () => {
      setShowDrawer(false);
      setSelectedProvider(null);
      setEditingConnection(null);
    },
    onDelete: () => {
      if (editingConnection) void handleDeleteConnection(editingConnection);
    },
    selectedGscSite,
    setSelectedGscSite,
    savedGscSite,
    onGscSiteSaved: setSavedGscSite,
    gscSites,
    gscSitesLoading,
    upsertPrimaryGscSite,
    onSetupChanged: refreshSetupState,
  };


  /*
   * One status per provider, shared by the row and the drawer header. A grant with no property or
   * site selected syncs nothing, so it reads "Action required" rather than a plain "Connected".
   * WordPress status comes from the plugin route, not from `connections`.
   */
  const statusOf = (provider: IntegrationProvider) => {
    const providerConnections = connections.filter(c => c.provider === provider.id);
    const connection = providerConnections[0];
    const isWordPress = provider.id === 'wordpress';
    const setupPending = !isWordPress && !!connection && isSetupIncomplete(connection, {
      hasGscSite: hasGscSite ?? undefined,
      hasBingSite: hasBingSite ?? undefined,
    });
    /*
     * A connection that worked once and no longer does says so first: its agents are paused until
     * someone reconnects. An MCP app still holding a pre-MCP token (Notion) counts, since agents
     * cannot use it.
     */
    const needsReconnect = !!connection && (connection.status === 'needs_reauth' || (provider.authType === 'mcp' && connection.transport !== 'mcp'));
    const status: { tone: BadgeTone; label: string } | null = needsReconnect
      ? { tone: 'red', label: 'Reconnect' }
      : connection?.status === 'error' ? { tone: 'amber', label: 'Not responding' }
      : isWordPress
      ? wpStatus === null ? null
        : wpStatus === 'connected' ? { tone: 'green', label: 'Connected' }
        : wpStatus === 'outdated' ? { tone: 'amber', label: 'Update plugin' }
        : wpStatus === 'pending' ? { tone: 'amber', label: 'Waiting' }
        : { tone: 'gray', label: 'Not connected' }
      : setupPending ? { tone: 'amber', label: 'Action required' }
      : providerConnections.length > 0
        ? connection?.is_active ? { tone: 'green', label: 'Connected' } : { tone: 'red', label: 'Inactive' }
        : { tone: 'gray', label: 'Not connected' };
    return { providerConnections, connection, setupPending, status, needsReconnect };
  };

  /*
   * The facts a connection stores, per provider. Choices you can change (the Search Console and
   * Bing site, the GA4 property) live in Settings instead, so nothing shows twice.
   */
  const detailsOf = (provider: IntegrationProvider, conn: Connection): DetailRow[] => {
    const config = (conn.config ?? {}) as ConnectionDetails;
    const rows: (DetailRow | null)[] = [
      provider.id === 'google_search_console' && gscLastSynced
        ? { icon: ArrowPathIcon, label: 'Last synced', value: formatDateTime(gscLastSynced) } : null,
      config.site_name ? { icon: GlobeAltIcon, label: 'Site', value: config.site_name } : null,
      config.site_url && provider.id === 'ghost' ? { icon: GlobeAltIcon, label: 'Site', value: config.site_url } : null,
      config.project_url ? { icon: GlobeAltIcon, label: 'Project', value: config.project_url } : null,
      config.project_id && provider.id === 'sanity' ? { icon: CircleStackIcon, label: 'Project', value: config.project_id } : null,
      config.dataset ? { icon: CircleStackIcon, label: 'Dataset', value: config.dataset } : null,
      config.document_type ? { icon: DocumentTextIcon, label: 'Document type', value: config.document_type } : null,
      { icon: KeyIcon, label: 'Connected with', value: provider.authType === 'oauth' || provider.authType === 'mcp' ? `${provider.name} sign-in` : 'API key' },
      conn.owner_user_id
        ? { icon: KeyIcon, label: 'Used by', value: 'Only you, and agents you run' }
        : provider.authType === 'mcp' ? { icon: KeyIcon, label: 'Used by', value: 'Everyone in this workspace' } : null,
      { icon: CalendarIcon, label: 'Connected on', value: formatDate(conn.created_at) },
    ];
    return rows.filter((r): r is DetailRow => r !== null);
  };

  const drawer = (
      <Sheet open={showDrawer} onOpenChange={(open) => { setShowDrawer(open); if (!open) drawerOnly?.onClose(false); }}>
        <SheetContent size="xl" padding="none" aria-describedby={undefined}>
          {selectedProvider && (() => {
            const provider = selectedProvider;
            const entry = aboutOf(provider);
            const { providerConnections, connection, setupPending, status } = statusOf(provider);
            const isWordPress = provider.id === 'wordpress';
            const { ConnectSection } = provider;
            const connected = isWordPress ? wpStatus === 'connected' || wpStatus === 'outdated'
              : provider.listsOwnConnections ? providerConnections.length > 0
              : !!editingConnection;
            const openConnectionId = isWordPress ? (connected ? wpConnectionId : null) : editingConnection?.id ?? null;
            return (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto flex max-w-4xl flex-col gap-8 px-10 pt-12 pb-16">
                  <SheetTitle className="sr-only">{provider.name}</SheetTitle>
                  <IntegrationHeader
                    logo={provider.logo}
                    title={provider.name}
                    status={status && <Badge tone={status.tone}>{status.label}</Badge>}
                    tagline={entry.tagline}
                    actions={
                      <>
                        {setupPending && connection && (
                          <Button onClick={() => setSetupModal({ provider: provider.id, connectionId: connection.id })}>
                            Finish setup
                          </Button>
                        )}
                        {editingConnection && !isWordPress && (
                          <Button variant="destructive-secondary" onClick={() => void handleDeleteConnection(editingConnection)}>
                            Disconnect
                          </Button>
                        )}
                      </>
                    }
                  />

                  <IntegrationHero prompts={entry.examples.map((text) => ({ logo: provider.logo, name: provider.name, text }))} />

                  <IntegrationColumns aside={<IntegrationAside entry={entry} name={provider.name} />}>
                    {!connected && (
                      <Section title="Overview">
                        <p className="text-sm text-foreground-secondary">{entry.overview}</p>
                      </Section>
                    )}

                    {editingConnection && !isWordPress && (
                      <Section title="Details">
                        <DetailsTable rows={detailsOf(provider, editingConnection)} />
                      </Section>
                    )}

                    {isWordPress ? (
                      currentWorkspace?.slug ? (
                        <Section title={connected ? 'Plugin' : 'Connect'}>
                          <WordPressConnectCard
                            workspaceSlug={currentWorkspace.slug}
                            onStatusChange={(status, conn) => {
                              setWpStatus(status);
                              setWpConnectionId(conn?.id ?? null);
                            }}
                          />
                        </Section>
                      ) : null
                    ) : ConnectSection ? (
                      <ConnectSection
                        provider={provider}
                        workspaceId={workspaceId}
                        connections={providerConnections}
                        onChanged={async () => {
                          const fresh = await fetchConnections(workspaceId);
                          setConnections(fresh);
                          if (!provider.listsOwnConnections) setEditingConnection(fresh.find((c) => c.provider === provider.id) ?? null);
                        }}
                        onDisconnect={(conn) => void handleDeleteConnection(conn)}
                      />
                    ) : (
                      <>
                        {provider.allowMultipleConnections && connections.some(c => c.provider === provider.id) && (
                          <Section
                            title="Connections"
                            actions={<Button variant="secondary" size="sm" onClick={() => setEditingConnection(null)}>Add connection</Button>}
                          >
                            <Card className="divide-y divide-border">
                              {connections.filter(c => c.provider === provider.id).map((conn) => (
                                <div key={conn.id} className="flex items-center justify-between gap-3 px-4 py-3">
                                  <div className="flex min-w-0 flex-col">
                                    <span className="truncate text-sm font-ui text-foreground">{(conn.config as ConnectionDetails | null)?.site_name || (conn.config as ConnectionDetails | null)?.property_name || conn.name}</span>
                                    <span className="text-xs text-muted-foreground">Connected {formatDate(conn.created_at)}</span>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <Button variant="secondary" size="sm" onClick={() => setEditingConnection(conn)}>Open</Button>
                                    <Button variant="destructive-secondary" size="sm" onClick={() => void handleDeleteConnection(conn)}>Disconnect</Button>
                                  </div>
                                </div>
                              ))}
                            </Card>
                          </Section>
                        )}
                        {formProps && (
                          <Section title={editingConnection ? 'Settings' : 'Connect'}>
                            <IntegrationForm {...formProps} />
                          </Section>
                        )}
                      </>
                    )}

                    <integrationDetailSlot.Render provider={provider} workspaceId={workspaceId} connectionId={openConnectionId} />
                  </IntegrationColumns>
                </div>
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>
  );

  const picker = (
    <>
      {/* Forced post-OAuth property/site picker (GA4 / GSC), can't be skipped */}
      {setupModal && (
        <FinishGoogleSetupModal
          open
          provider={setupModal.provider}
          connectionId={setupModal.connectionId}
          workspaceId={workspaceId}
          workspaceSlug={currentWorkspace?.slug}
          onComplete={() => {
            setSetupModal(null);
            // Both, and in this order: the badge reads the site tables, the row reads connections.
            void refreshSetupState();
            void loadConnections();
          }}
          onReconnect={() => startReconnect(setupModal.provider)}
        />
      )}
    </>
  );

  // Opened from a connect card in the chat: the same drawer, without the page around it.
  if (drawerOnly) return <>{drawer}{picker}</>;

  return (
    <SettingsView section="integrations">
      <integrationsPageSlot.Render onConnected={() => void loadConnections()} />
      <IntegrationHero prompts={heroPrompts()} />
      <div className="mt-6 grid grid-cols-1 gap-x-12 gap-y-4 md:grid-cols-2">
        {isLoading
          ? Array.from({ length: 8 }).map((_, i) => (
              <SettingsRow
                key={i}
                icon={<Skeleton className="size-6" />}
                title={<Skeleton className="h-5 w-32" />}
                description={<Skeleton className="mt-1 h-4 w-48 max-w-full" />}
              />
            ))
          : providers.map((provider) => {
              const { providerConnections, connection, setupPending, status, needsReconnect } = statusOf(provider);
              const Logo = provider.logo;
              return (
                <SettingsRow
                  key={provider.id}
                  icon={<Logo />}
                  title={
                    <>
                      <span className="truncate">{provider.name}</span>
                      {status ? <Badge tone={status.tone}>{status.label}</Badge> : <Skeleton className="h-5 w-24" />}
                    </>
                  }
                  description={
                    <>
                      <span className="block truncate" title={provider.description}>{provider.description}</span>
                      {provider.allowMultipleConnections && providerConnections.length > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {providerConnections.length} connection{providerConnections.length > 1 ? 's' : ''} configured
                        </span>
                      )}
                      {needsReconnect && (
                        <span className="block text-xs text-warning">Agents using it are paused until you reconnect</span>
                      )}
                      {!connection && provider.personal && (
                        <span className="block text-xs text-muted-foreground">Personal: each person connects their own</span>
                      )}
                      {setupPending && (
                        <span className="block text-xs text-warning">
                          {setupIncompleteLabel(provider.id)} to start syncing
                        </span>
                      )}
                    </>
                  }
                  action={
                    <Button
                      size="sm"
                      variant={setupPending || needsReconnect ? 'default' : 'secondary'}
                      onClick={() =>
                        // Jump straight into the picker rather than the general drawer: the whole
                        // failure mode is users not knowing the picker exists.
                        setupPending && connection
                          ? setSetupModal({ provider: provider.id, connectionId: connection.id })
                          : openDrawer(provider, provider.listsOwnConnections ? undefined : connection || undefined)
                      }
                    >
                      {needsReconnect ? 'Reconnect'
                        : setupPending ? 'Finish setup'
                        : (provider.allowMultipleConnections ? 'Manage' : 'Configure')}
                    </Button>
                  }
                />
              );
            })}
      </div>

      {drawer}

      {picker}
    </SettingsView>
  );
}
