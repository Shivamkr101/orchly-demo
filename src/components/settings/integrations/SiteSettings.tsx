'use client';

/**
 * The site pickers inside a connected provider's drawer: Google Search Console and Bing Webmaster
 * Tools each sync exactly one site per workspace, and nothing syncs until one is chosen.
 */
import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { toast } from '@/components/ui/toast';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { Loading, fetchBingSitesForWorkspace } from './shared';
import posthog from 'posthog-js';
import { messageOf } from '@/lib/errors';

export interface GscSiteProps {
  workspaceId: string;
  // savedGscSite is what the sync uses now; the picker only offers to save (and warns about the
  // backfill) once the choice differs from it.
  savedGscSite?: string;
  onGscSiteSaved?: (site: string) => void;
  selectedGscSite?: string;
  setSelectedGscSite?: (site: string) => void;
  gscSites?: string[];
  /** The account's sites are still being read: "none" is not an answer yet. */
  gscSitesLoading?: boolean;
  upsertPrimaryGscSite?: (workspaceId: string, site: string) => Promise<void>;
  /** Called after a site choice is written, so the row's "Action required" badge stops being stale. */
  onSetupChanged?: () => void;
}

/** The Search Console site picker, and its Save button once the choice differs from the saved one. */
export function GscSiteSettings({
  workspaceId, selectedGscSite, setSelectedGscSite, savedGscSite, onGscSiteSaved, gscSites, gscSitesLoading,
  upsertPrimaryGscSite, onSetupChanged,
}: GscSiteProps) {
  const [isLoading, setIsLoading] = useState(false);
  const { currentWorkspace } = useWorkspaceStore();

  return (
    <>
      {gscSites && setSelectedGscSite && (
        <Field label="Site" htmlFor="site" hint="Select the property to sync for this workspace.">
          <Select value={selectedGscSite} onValueChange={setSelectedGscSite} disabled={gscSitesLoading}>
            <SelectTrigger id="site">
              {/* "No sites available" while the list is still being fetched is a verdict the
                  panel has not earned yet, so the wait says it is waiting. */}
              <SelectValue placeholder={gscSitesLoading ? 'Reading your sites…' : gscSites.length ? 'Select a site' : 'No sites available'} />
            </SelectTrigger>
            <SelectContent>
              {gscSites.map((s: string) => (<SelectItem key={s} value={s}>{s}</SelectItem>))}
            </SelectContent>
          </Select>
          {selectedGscSite && savedGscSite && selectedGscSite !== savedGscSite && (
            <Alert tone="warning">
              <AlertDescription>Changing the site later will enqueue a historical backfill and may replace metrics associated with this workspace.</AlertDescription>
            </Alert>
          )}
        </Field>
      )}

      {selectedGscSite && selectedGscSite !== savedGscSite && upsertPrimaryGscSite && (
        <Button
          type="button"
          className="self-start"
          loading={isLoading}
          onClick={async () => {
            setIsLoading(true);
            try {
              await upsertPrimaryGscSite(workspaceId, selectedGscSite);
              onGscSiteSaved?.(selectedGscSite);
              onSetupChanged?.();
              // Fire-and-forget: kick off the first-time Tinybird backfill (Inngest gsc/backfill.requested).
              // The daily cron also self-heals never-synced sites, so this is best-effort.
              if (currentWorkspace?.slug) {
                fetch(`/api/organic/gsc/backfill?workspace=${currentWorkspace.slug}`, { method: 'POST' }).catch(() => {});
              }
              toast('Site saved', { description: `Now syncing ${selectedGscSite}.` });
            } catch (e) {
              toast.error('Error', { description: messageOf(e) || 'Failed to save site' });
            } finally {
              setIsLoading(false);
            }
          }}
        >
          Save site
        </Button>
      )}
    </>
  );
}

/**
 * Bing Webmaster Tools site configuration (parity with GSC/GA4). Bing needs a site chosen just like
 * GSC and GA4, but the drawer never offered one: the picker existed only in the post-OAuth modal,
 * so anyone who missed that modal had no way to finish setup. Result: 1 connection, 0 rows in
 * bing_site_configs.
 */
export function BingSiteSettings({ connectionId, onSetupChanged }: { connectionId: string; onSetupChanged?: () => void }) {
  const { currentWorkspace } = useWorkspaceStore();
  const [bingSites, setBingSites] = useState<string[]>([]);
  const [selectedBingSite, setSelectedBingSite] = useState<string>('');
  // True until the first answer: the effect below runs after the first paint, and a frame of
  // "No verified sites found" before it is a wrong answer, not a loading state.
  const [loadingBingSites, setLoadingBingSites] = useState(true);
  const [savingBingSite, setSavingBingSite] = useState(false);

  // Load Bing sites (and the currently saved one).
  useEffect(() => {
    const slug = currentWorkspace?.slug;
    if (!slug) { setLoadingBingSites(false); return; }
    let cancelled = false;
    (async () => {
      setLoadingBingSites(true);
      try {
        const [sites, savedRes] = await Promise.all([
          fetchBingSitesForWorkspace(slug),
          fetch(`/api/organic/bing/site?workspace=${slug}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        if (cancelled) return;
        setBingSites(sites);
        const saved = savedRes?.site_url || savedRes?.config?.site_url || '';
        // Pre-select the saved site, or the only one on offer.
        if (saved) setSelectedBingSite(saved);
        else if (sites.length === 1) setSelectedBingSite(sites[0]);
      } catch (e) {
        if (!cancelled) posthog.captureException(e, { source: 'settings-bing-sites' });
      } finally {
        if (!cancelled) setLoadingBingSites(false);
      }
    })();
    return () => { cancelled = true; };
  }, [connectionId, currentWorkspace?.slug]);

  const handleSaveBingSite = async () => {
    const slug = currentWorkspace?.slug;
    if (!selectedBingSite || !slug) return;
    setSavingBingSite(true);
    try {
      const res = await fetch(`/api/organic/bing/site?workspace=${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site_url: selectedBingSite }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Failed to save site');
      }
      toast('Site saved', { description: `Now tracking ${selectedBingSite}.` });
      onSetupChanged?.();
    } catch (e) {
      toast.error('Error', { description: messageOf(e) || 'Failed to save site' });
    } finally {
      setSavingBingSite(false);
    }
  };

  return (
    <Field label="Site" htmlFor="bing-site" hint="Select the verified Bing property to track. This is required to activate the integration.">
      {loadingBingSites ? (
        <Loading>Loading sites...</Loading>
      ) : (
        <>
          <Select value={selectedBingSite} onValueChange={setSelectedBingSite}>
            <SelectTrigger id="bing-site">
              <SelectValue placeholder={bingSites.length ? 'Select a site' : 'No verified sites found'} />
            </SelectTrigger>
            <SelectContent>
              {bingSites.map((s) => (<SelectItem key={s} value={s}>{s}</SelectItem>))}
            </SelectContent>
          </Select>
          {bingSites.length === 0 && (
            <Alert tone="warning">
              <AlertDescription>No verified sites on this Bing account. Verify a site in Bing Webmaster Tools, then reopen this panel.</AlertDescription>
            </Alert>
          )}
          {selectedBingSite && (
            <Button type="button" onClick={handleSaveBingSite} disabled={savingBingSite} className="mt-2 self-start">
              {savingBingSite ? 'Saving...' : 'Save site'}
            </Button>
          )}
        </>
      )}
    </Field>
  );
}
