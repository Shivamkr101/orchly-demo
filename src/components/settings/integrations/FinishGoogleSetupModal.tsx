'use client';

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { toast } from '@/components/ui/toast';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { describeGoogleSetupError, type GoogleSetupError } from '@/lib/integrations/google-setup';
import { messageOf } from '@/lib/errors';
import {
  Loading, fetchBingSitesForWorkspace, fetchConnectionConfig, fetchGscSitesForWorkspace, saveGa4Property, upsertPrimaryGscSite,
} from './shared';

/** A property from GET /api/integrations/ga4/properties. */
interface Ga4Property { propertyId: string; propertyName?: string; measurementId?: string; websiteUrl?: string }

/**
 * Forced post-OAuth setup: a non-dismissible modal (AlertDialog has no close button / outside-click / Esc dismiss) that
 * makes the user pick their GA4 property or GSC site before they can continue; without it, nothing syncs.
 * Saves the selection where the daily sync reads it (connections.config.property_id / gsc_site_configs) and
 * kicks off the first-time backfill.
 */
export function FinishGoogleSetupModal({ open, provider, connectionId, workspaceId, workspaceSlug, onComplete, onReconnect }: {
  open: boolean; provider: string; connectionId: string; workspaceId: string; workspaceSlug?: string;
  onComplete: () => void;
  /** Re-run OAuth. Offered when the stored grant can never work (expired or missing scope). */
  onReconnect?: () => void;
}) {
  const isGa = provider === 'google_analytics';
  const isBing = provider === 'bing_webmaster_tools';
  const serviceName = isGa ? 'Google Analytics' : isBing ? 'Bing Webmaster Tools' : 'Search Console';
  const [options, setOptions] = useState<{ value: string; label: string; meta?: Ga4Property }[]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<GoogleSetupError | null>(null);
  // Set when there is exactly one option and we complete setup without making the user click.
  const [autoFinishing, setAutoFinishing] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        if (isGa) {
          const res = await fetch(`/api/integrations/ga4/properties?connection_id=${connectionId}`);
          const data = (await res.json().catch(() => ({}))) as { properties?: Ga4Property[] };
          // res.ok was never checked here, so a 403 fell through to `data.properties || []`
          // and rendered as a benign "No properties available" the user could do nothing about.
          if (!res.ok) {
            if (!cancelled) setLoadError(describeGoogleSetupError(res.status, data));
            return;
          }
          const opts = (data.properties || []).map((p) => ({ value: p.propertyId, label: p.propertyName || p.propertyId, meta: p }));
          if (!cancelled) { setOptions(opts); if (opts.length === 1) setSelected(opts[0].value); }
        } else if (isBing) {
          const sites = await fetchBingSitesForWorkspace(workspaceSlug || '');
          const opts = sites.map((s) => ({ value: s, label: s }));
          if (!cancelled) { setOptions(opts); if (opts.length === 1) setSelected(opts[0].value); }
        } else {
          const sites = await fetchGscSitesForWorkspace(workspaceId);
          const opts = sites.map((s) => ({ value: s, label: s }));
          if (!cancelled) { setOptions(opts); if (opts.length === 1) setSelected(opts[0].value); }
        }
      } catch {
        if (!cancelled) toast.error('Error', { description: `Could not load your ${isGa ? 'properties' : 'sites'}` });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, connectionId, workspaceId, isGa]); // eslint-disable-line react-hooks/exhaustive-deps

  // Exactly one property/site: finish setup without making the user confirm a list of one.
  // Choosing from a single-item dropdown is pure drop-off, and drop-off here left the whole
  // integration dead. The drawer stays available to change it afterwards.
  useEffect(() => {
    if (!open || loading || saving || autoFinishing) return;
    if (options.length !== 1 || !selected) return;
    setAutoFinishing(true);
    void finish({ auto: true });
  }, [open, loading, options.length, selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = async (opts?: { auto?: boolean }) => {
    if (!selected) return;
    setSaving(true);
    try {
      if (isGa) {
        const meta = options.find((o) => o.value === selected)?.meta || {};
        const baseConfig = await fetchConnectionConfig(connectionId);
        await saveGa4Property({ connectionId, workspaceId, baseConfig, propertyId: selected, property: meta });
        if (workspaceSlug) fetch(`/api/analytics/ga/backfill?workspace=${workspaceSlug}`, { method: 'POST' }).catch(() => {});
      } else if (isBing) {
        const res = await fetch(`/api/organic/bing/site?workspace=${workspaceSlug}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ site_url: selected }),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || 'Failed to save site');
        // Bing sync jobs land in a follow-up slice; the site config is enough to light them up.
      } else {
        await upsertPrimaryGscSite(workspaceId, selected);
        if (workspaceSlug) fetch(`/api/organic/gsc/backfill?workspace=${workspaceSlug}`, { method: 'POST' }).catch(() => {});
      }
      const chosen = options.find((o) => o.value === selected)?.label ?? selected;
      toast('All set!', { description: opts?.auto
          // Name what was chosen, since the user never picked it themselves.
          ? `${isGa ? 'Property' : 'Site'} "${chosen}" connected automatically. We're pulling your data now.`
          : `${isGa ? 'Property' : 'Site'} connected. We're pulling your data now.` });
      onComplete();
    } catch (e) {
      setAutoFinishing(false);
      toast.error('Error', { description: messageOf(e) || 'Failed to save' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Finish connecting {serviceName}</AlertDialogTitle>
          <AlertDialogDescription>
            Select the {isGa ? 'GA4 property' : 'site'} to track for this workspace. This is required before we can sync your data.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div>
          {loading ? (
            <Loading>Loading your {isGa ? 'properties' : 'sites'}…</Loading>
          ) : autoFinishing || saving ? (
            <Loading>Finishing setup…</Loading>
          ) : loadError ? (
            <div className="flex flex-col items-start gap-3">
              <Alert tone="danger"><AlertDescription>{loadError.message}</AlertDescription></Alert>
              {loadError.needsReconnect && (
                <Button variant="secondary" onClick={() => onReconnect?.()}>
                  Reconnect {serviceName}
                </Button>
              )}
            </div>
          ) : options.length === 0 ? (
            <Alert tone="warning"><AlertDescription>No {isGa ? 'properties' : 'verified sites'} found on this Google account. Make sure you have access, then reconnect.</AlertDescription></Alert>
          ) : (
            <Select value={selected} onValueChange={setSelected}>
              <SelectTrigger size="lg"><SelectValue placeholder={`Select a ${isGa ? 'property' : 'site'}`} /></SelectTrigger>
              <SelectContent>
                {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
        <AlertDialogFooter>
          {/* Wrapped, not passed directly: finish() takes an options object and React would
              otherwise hand it the click event as `opts`. */}
          <Button onClick={() => finish()} disabled={!selected || saving || loading || !!loadError}>
            {saving ? 'Saving…' : 'Finish setup'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
