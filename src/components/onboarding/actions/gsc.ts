import { oauthAuthUrl } from '@/components/settings/integrations/shared';
import { toast } from '@/components/ui/toast';
import type { WizardState } from '../useWizardState';
import { fetchActiveGscConnectionId, fetchFirstGscSite, replaceGscSiteConfig } from '../data';
import { bareHost } from '@/lib/url';
import posthog from 'posthog-js';

/** The website host of a Search Console property: `sc-domain:example.com` or `https://www.example.com/` -> `example.com`. */
export const gscSiteToWebsite = (siteUrl: string): string => bareHost(siteUrl.replace(/^sc-domain:/, '')) ?? '';

type EnsureWorkspace = () => Promise<{ id: string; slug: string } | null>;

/** The GSC-first brand step: connect Search Console, list its verified sites, and pick one. */
export function createGscActions(s: WizardState, ensureWorkspace: EnsureWorkspace) {
  const {
    setGscConnecting, setGscLoadingSites, setGscSites, setGscSavingSite, setGscSelectedSite, setShowManualUrl,
    setData, setGscConnected, gscConnectionCheckedRef,
  } = s;

  // Launch the Google OAuth flow for this workspace, flagged as onboarding so the callback page
  // routes the user back into this wizard (api/integrations/oauth/start, then src/app/oauth-callback/page.tsx).
  const connectGsc = async () => {
    try {
      setGscConnecting(true);
      // Make sure a workspace exists to attach the connection to (self-heals if the signup trigger
      // lagged / bailed). Without this, a fast signup → connect could fail with "No workspace found".
      const ws = await ensureWorkspace();
      if (!ws?.id) {
        throw new Error('Your workspace is still being set up. Please try again in a moment.');
      }
      const authUrl = await oauthAuthUrl({
        provider: 'google_search_console',
        workspaceId: ws.id,
        onboarding: true,
        onboardingStep: 'brand_website',
      });
      // Full-page redirect to Google; we come back to /oauth-callback → '/' → this wizard.
      window.location.href = authUrl;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      toast.error('Could not connect Google Search Console', { description: message || 'Please try again, or enter your website manually.' });
      setGscConnecting(false);
    }
  };

  // Fetch the user's verified GSC sites. Auto-selects when there is exactly one.
  const fetchGscSites = async (autoSelectSingle = true) => {
    const ws = await ensureWorkspace();
    if (!ws?.id) return;
    try {
      setGscLoadingSites(true);
      const resp = await fetch(`/api/integrations/gsc/sites?workspaceId=${encodeURIComponent(ws.id)}`);
      if (!resp.ok) {
        posthog.captureException(new Error(`GSC site list failed: HTTP ${resp.status}`), { source: 'onboarding-gsc' });
        return;
      }
      const js = await resp.json();
      const sites: string[] = (js?.data?.siteEntry || [])
        .map((s: { siteUrl?: string }) => s.siteUrl)
        .filter(Boolean);
      setGscSites(sites);
      if (sites.length === 1 && autoSelectSingle) {
        await selectGscSite(sites[0]);
      }
    } catch (e) {
      posthog.captureException(e, { source: 'onboarding-gsc' });
    } finally {
      setGscLoadingSites(false);
    }
  };

  // Persist the chosen GSC property as this workspace's primary site and kick off a backfill so
  // organic data starts flowing during onboarding. Also fills the website field for scraping.
  const selectGscSite = async (siteUrl: string) => {
    const ws = await ensureWorkspace();
    if (!ws?.id) return;
    try {
      setGscSavingSite(true);
      setGscSelectedSite(siteUrl);
      setShowManualUrl(false);
      // Fill the website used for scraping / brand_url from the property.
      const website = gscSiteToWebsite(siteUrl);
      if (website) setData((prev) => ({ ...prev, companyUrl: website }));

      // Look up the active GSC connection for this workspace.
      const connectionId = await fetchActiveGscConnectionId(ws.id);

      if (connectionId) {
        // One primary site per workspace: clear then insert (matches Settings' behaviour).
        // NB: store the RAW GSC property string: the sync/ingest layer queries GSC with it.
        await replaceGscSiteConfig(ws.id, siteUrl, connectionId);

        // Fire-and-forget backfill (server derives siteUrl from gsc_site_configs).
        if (ws.slug) {
          fetch(`/api/organic/gsc/backfill?workspace=${encodeURIComponent(ws.slug)}`, {
            method: 'POST',
          }).catch(() => {
            // The scheduled GSC sync backfills the site anyway; this only gets data in sooner.
          });
        }
      }
    } catch (e) {
      posthog.captureException(e, { source: 'onboarding-gsc' });
    } finally {
      setGscSavingSite(false);
    }
  };

  // On the brand step, detect an already-connected GSC (e.g. just returned from the OAuth round-trip) and
  // load the site list so the picker / auto-select can render.
  const checkGscConnection = async () => {
    const ws = await ensureWorkspace();
    if (!ws?.id) {
      // Couldn't resolve a workspace yet: allow a later retry.
      gscConnectionCheckedRef.current = false;
      return;
    }
    const connectionId = await fetchActiveGscConnectionId(ws.id, { maybe: true });
    if (connectionId) {
      setGscConnected(true);
      // If a primary site is already chosen, reflect it; else load the list (auto-selects single).
      const existingSite = await fetchFirstGscSite(ws.id);
      if (existingSite) {
        setGscSelectedSite(existingSite);
        const website = gscSiteToWebsite(existingSite);
        if (website) setData((prev) => ({ ...prev, companyUrl: website }));
        // Still load the full list so the user can change their pick.
        fetchGscSites(false);
      } else {
        fetchGscSites(true);
      }
    }
  };

  return { connectGsc, selectGscSite, checkGscConnection };
}
