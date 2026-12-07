import { createSitemapConfig } from '@/lib/supabase';
import { toast } from '@/components/ui/toast';
import { errorMessage } from '@/lib/errors';
import type { TablesUpdate } from '@/types/database';
import type { WizardState } from '../useWizardState';
import type { createPersistenceActions } from './persistence';
import {
  addOrganizationAdmin, createOrganization, fetchUserOrgId,
  fetchUserWorkspace, fetchWorkspaceOrgId, renameWorkspace, updateOrganization, upsertBrandProfile,
  workspaceSlugTaken,
} from '../data';
import { createWorkspaceAsAdmin } from '@/lib/workspace/create';
import posthog from 'posthog-js';
import { useWorkspaceStore } from '@/stores/workspace-store';

type Persistence = ReturnType<typeof createPersistenceActions>;

/** The brand_website step: the workspace the wizard fills in, and saving the brand and website into it. */
export function createWorkspaceActions(
  s: WizardState,
  { preScrapeWebsite }: Persistence,
  completeStep: (key: string) => Promise<void>,
) {
  const {
    user, data, currentWorkspace, loadWorkspaces, orgId, userType, agencyName, agencyWebsite,
    ensureWorkspaceRef, setIsLoading,
  } = s;

  /** A free workspace slug from the brand name: accents folded to ASCII, then a counter on a clash. */
  const generateUniqueSlug = async (baseName: string): Promise<string> => {
    let slug = baseName
      .toLowerCase()
      .normalize('NFD') // decompose accented chars (é → e + ́)
      .replace(/[̀-ͯ]/g, '') // strip accent marks
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    // A name of only non-Latin characters or emoji leaves nothing.
    if (!slug) {
      slug = `workspace-${Math.random().toString(36).slice(2, 8)}`;
    }

    // Slugs are unique across all workspaces, not per organization.
    if (!(await workspaceSlugTaken(slug))) {
      return slug;
    }

    let counter = 1;
    let newSlug = `${slug}-${counter}`;

    while (true) {
      if (!(await workspaceSlugTaken(newSlug))) {
        return newSlug;
      }

      counter++;
      newSlug = `${slug}-${counter}`;
    }
  };

  /*
   * The brand step needs a workspace before the person connects Google (the OAuth connection is
   * keyed to it). handle_new_user creates one in the signup transaction, so by the time there is a
   * session it exists, unless the trigger bailed (it logs why). Then the wizard creates the
   * organization and workspace itself, as the trigger would (docs/features/onboarding.md).
   */
  const doEnsureWorkspace = async (): Promise<{ id: string; slug: string } | null> => {
    if (currentWorkspace?.id) return { id: currentWorkspace.id, slug: currentWorkspace.slug };
    if (!user?.id) return null;

    // The store may not have loaded it yet.
    const existing = await fetchUserWorkspace(user.id);
    if (existing?.id) {
      await loadWorkspaces().catch(() => {});
      return { id: existing.id, slug: existing.slug };
    }

    // The trigger creates both together, so with no workspace the organization may be missing too.
    let organizationId: string | null = orgId;
    if (!organizationId) {
      organizationId = await fetchUserOrgId(user.id);
    }
    if (!organizationId) {
      const emailLocal = (user.email?.split('@')[0] || 'user').toLowerCase();
      const orgSlug = `${emailLocal.replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 8)}`;
      organizationId = await createOrganization({ name: `${emailLocal}'s Organization`, slug: orgSlug, created_by: user.id });
      if (organizationId) {
        await addOrganizationAdmin(organizationId, user.id);
      }
    }
    if (!organizationId) return null;

    // A placeholder the brand step renames: the brand name if typed already, else from the email.
    const base =
      (data.companyName?.trim() || user.email?.split('@')[0] || 'workspace')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'workspace';
    const slug = `${base}-${Math.random().toString(36).slice(2, 8)}`;
    let created: { id: string; slug: string };
    try {
      created = await createWorkspaceAsAdmin({
        name: data.companyName?.trim() || `${user.email?.split('@')[0] || 'My'}'s Workspace`,
        slug,
        organizationId,
        userId: user.id,
      });
    } catch (e) {
      toast.error('Could not set up your workspace', { description: errorMessage(e) });
      return null;
    }
    // Upsert, so a profile shell that already exists is kept.
    await upsertBrandProfile({ workspace_id: created.id });
    await loadWorkspaces().catch(() => {});
    return created;
  };

  const ensureWorkspace = (): Promise<{ id: string; slug: string } | null> => {
    if (ensureWorkspaceRef.current) return ensureWorkspaceRef.current;
    const p = doEnsureWorkspace();
    ensureWorkspaceRef.current = p;
    p.finally(() => {
      ensureWorkspaceRef.current = null;
    });
    return p;
  };

  // Brand name and website. The website comes from the selected GSC property or manual entry:
  // either way data.companyUrl is set.
  const handleCompanyInfoSubmit = async () => {
    if (!data.companyName || !data.companyName.trim() || !data.companyUrl || !data.companyUrl.trim()) {
      toast.error('Missing information', { description: 'Please add your brand name and website (connect Google Search Console or enter it manually).' });
      return;
    }

    try {
      setIsLoading(true);

      if (!user?.id) {
        throw new Error('No user found');
      }

      const ensured = await ensureWorkspace();
      if (!ensured?.id) {
        throw new Error('Your workspace is still being set up. Please try again in a moment.');
      }

      // Derive the org id from the resolved workspace (needed for slug generation + the org update).
      let organizationId: string | null = orgId;
      if (!organizationId) {
        organizationId = await fetchWorkspaceOrgId(ensured.id, { maybe: true });
      }
      if (!organizationId) throw new Error('No organization found for user');

      // Background rename: give the (placeholder) workspace the brand name + a fresh slug. Safe to
      // change the slug because onboarding isn't complete: nobody holds the old URL yet.
      let workspace: { id: string; slug: string } = ensured;
      const newSlug = await generateUniqueSlug(data.companyName);
      const updatedWs = await renameWorkspace(ensured.id, { name: data.companyName, slug: newSlug });
      if (updatedWs) {
        workspace = updatedWs;
      } else {
        // Slug clash or other issue: rename only, keeping the existing slug.
        const renamedWs = await renameWorkspace(ensured.id, { name: data.companyName });
        if (renamedWs) workspace = renamedWs;
      }
      // The loaded list keeps the old slug otherwise (loading again is a no-op once loaded), and
      // finishing onboarding would open that dead address.
      useWorkspaceStore.getState().patchWorkspace(workspace.id, { name: data.companyName, slug: workspace.slug });

      // Brand profile: brand name and website now (market and language are their own step). Upsert
      // to co-exist with the empty shell created at signup.
      const { error: brandProfileError } = await upsertBrandProfile({
        workspace_id: workspace.id,
        brand_name: data.companyName,
        brand_url: data.companyUrl,
      });

      if (!brandProfileError) {
        // Brand Brain builds itself from the website in the background (inngest brain-setup): key
        // pages, overview, voice, colours, then Company/Products/Audience/Voice items. Server side,
        // so closing the tab does not stop it; keepalive lets the request finish if the page unloads.
        fetch('/api/brain/setup', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace_id: workspace.id }),
        }).catch(() => {});
      }
      if (brandProfileError) {
        posthog.captureException(brandProfileError, { source: 'onboarding-brand-profile' });
      }

      // Derive the conventional sitemap URL once: used both for the organizations.sitemap_url
      // column (so it is set now, not only on completion) and to create the sitemap_config.
      const derivedSitemapUrl = (() => {
        const u = (data.companyUrl || '').trim().replace(/\/$/, '');
        if (!u) return null;
        return `${u.startsWith('http') ? u : `https://${u}`}/sitemap.xml`;
      })();

      // Update organization with company info, user type, and agency info (if applicable)
      const orgUpdateData: TablesUpdate<'organizations'> = {
        company_name: data.companyName,
        company_url: data.companyUrl,
        user_type: userType
      };
      if (derivedSitemapUrl) {
        orgUpdateData.sitemap_url = derivedSitemapUrl;
      }

      // Save agency info to organization if user is an agency
      if (userType === 'agency') {
        orgUpdateData.agency_name = agencyName;
        orgUpdateData.agency_website = agencyWebsite;
      }

      // Set the org's display name from onboarding instead of the signup default
      // ("{Full Name}'s Organization", from the handle_new_user trigger): an agency's
      // name for agencies, otherwise the brand/company name. Guard against empty so we
      // never blank out the existing name.
      const desiredOrgName = (userType === 'agency' ? agencyName : data.companyName)?.trim();
      if (desiredOrgName) {
        orgUpdateData.name = desiredOrgName;
      }

      await updateOrganization(organizationId, orgUpdateData);

      // Reload workspaces to update store
      await loadWorkspaces();

      // Warm the homepage scrape in the background; the topics step scrapes itself if this has not finished.
      preScrapeWebsite().catch(() => {});

      // The workspace's sitemap_config, from the conventional `${companyUrl}/sitemap.xml`, so page
      // discovery works without asking for it. Creating it starts a sync, which fills sitemap_urls
      // and feeds the content graph. Editable later in Brand > Sitemap. Background, non-blocking.
      if (derivedSitemapUrl) {
        createSitemapConfig(workspace.id, { sitemap_url: derivedSitemapUrl }).catch((error) => {
          posthog.captureException(error, { source: 'onboarding-sitemap-config' });
        });
      }

      await completeStep('brand_website');
    } catch (error) {
      toast.error('Failed to create workspace', { description: errorMessage(error, 'Please try again.') });
    } finally {
      setIsLoading(false);
    }
  };

  return { ensureWorkspace, handleCompanyInfoSubmit };
}
