/**
 * Resume: read the saved onboarding state once, when the user first becomes available, and put the
 * wizard back where it was. An organization that finished onboarding is sent to its workspace instead.
 */
import type { WizardState } from './useWizardState';
import { selectAllPrompts, toWizardCompetitor, type OnboardingState, type WizardCompetitor } from './config';
import { onboardingHooks } from './registry';
import { resumeStepKey } from './step-order';
import { fromJson } from '@/lib/supabase/json';
import { draftsFromResult } from '@/components/ai-visibility/discovery/drafts';
import {
  fetchActiveCompetitors, fetchBrandMarket, fetchFirstWorkspaceId, fetchFirstWorkspaceSlug, fetchOnboardingOrg,
} from './data';
import posthog from 'posthog-js';

export async function loadSavedState(s: WizardState, order: readonly string[]) {
  const {
    user, loadWorkspaces, router, currentWorkspace, drafts, setCurrentStepKey, setUserType, setAgencyName, setAgencyWebsite,
    setData, setSitemapManuallyEdited, setDiscovery, setGeneratedTopics, setSelectedTopics, setSelectedPrompts,
    setAllCompetitors, setSelectedCompetitors, setStateLoaded,
  } = s;

  if (!user) return;

  try {
    await loadWorkspaces();

    const orgData = await fetchOnboardingOrg(user.id);

    if (orgData?.organization && orgData.organization_id) {
      const org = orgData.organization;
      const organizationId = orgData.organization_id;

      if (org.ai_onboarding_complete) {
        const firstSlug = await fetchFirstWorkspaceSlug(organizationId);
        router.push(firstSlug ? `/${firstSlug}` : '/');
        return;
      }

      for (const hooks of onboardingHooks.list()) {
        if (await hooks.resume?.({ userId: user.id, organizationId, org, router })) return;
      }

      const savedState = fromJson<OnboardingState>(org.onboarding_state) ?? {};

      // The key is preferred; older rows carry only the legacy number.
      setCurrentStepKey(resumeStepKey(order, savedState.onboarding_current_step_key, org.onboarding_current_step));

      // Restore user type and agency info
      // Priority: database column > onboarding_state
      if (org.user_type) {
        setUserType(org.user_type as 'brand' | 'agency');
      } else if (savedState.userType) {
        setUserType(savedState.userType);
      }

      if (org.agency_name) {
        setAgencyName(org.agency_name);
      } else if (savedState.agencyName) {
        setAgencyName(savedState.agencyName);
      }

      if (org.agency_website) {
        setAgencyWebsite(org.agency_website);
      } else if (savedState.agencyWebsite) {
        setAgencyWebsite(savedState.agencyWebsite);
      }

      // Restore form data
      if (org.company_name || savedState.companyName) {
        const restoredCompanyUrl = org.company_url || savedState.companyUrl || '';
        const restoredSitemapUrl = savedState.sitemapUrl || '';

        // Load primary market and language from workspace or saved state
        let restoredPrimaryMarket = savedState.primaryMarket || 'US';
        let restoredPrimaryLanguage = savedState.primaryLanguage || 'en';

        // Try to load from brand_profiles if available (query directly to avoid state timing issues)
        try {
          const firstWorkspaceId = await fetchFirstWorkspaceId(orgData.organization_id);

          if (firstWorkspaceId) {
            const bpData = await fetchBrandMarket(firstWorkspaceId);

            if (bpData?.primary_market) {
              restoredPrimaryMarket = bpData.primary_market;
            }
            if (bpData?.primary_language) {
              restoredPrimaryLanguage = bpData.primary_language;
            }
          }
        } catch {
          // No workspace yet: the saved state's values stand.
        }

        setData({
          companyName: org.company_name || savedState.companyName || '',
          companyUrl: restoredCompanyUrl,
          sitemapUrl: restoredSitemapUrl,
          discoverySource: org.discovery_source || savedState.discoverySource || '',
          discoveryPlatform: org.discovery_platform || savedState.discoveryPlatform || '',
          discoveryDetail: org.discovery_detail || savedState.discoveryDetail || '',
          primaryMarket: restoredPrimaryMarket,
          primaryLanguage: restoredPrimaryLanguage
        });

        // Check if sitemap URL was manually edited (doesn't match expected auto-generated pattern)
        if (restoredSitemapUrl && restoredCompanyUrl) {
          const normalizedUrl = restoredCompanyUrl.trim().replace(/\/$/, '');
          const expectedSitemap = `${normalizedUrl.startsWith('http') ? normalizedUrl : `https://${normalizedUrl}`}/sitemap.xml`;
          if (restoredSitemapUrl !== expectedSitemap) {
            setSitemapManuallyEdited(true);
          }
        }
      }

      // Restore the discovery review, rebuilt from the saved run.
      if (savedState.discovery?.prompts) {
        setDiscovery(savedState.discovery);
        drafts.reset(draftsFromResult(savedState.discovery));
      }

      // Restore topics and prompts
      if (savedState.generatedTopics) {
        setGeneratedTopics(savedState.generatedTopics);
      }
      if (savedState.selectedTopics) {
        setSelectedTopics(new Set(savedState.selectedTopics));
      }
      const restoredPrompts = new Map<number, Set<number>>();
      if (savedState.selectedPrompts) {
        Object.entries(savedState.selectedPrompts as Record<string, number[]>).forEach(([key, value]) => {
          restoredPrompts.set(parseInt(key), new Set<number>(value));
        });
      }
      if (restoredPrompts.size > 0) {
        setSelectedPrompts(restoredPrompts);
      } else if (savedState.generatedTopics?.length) {
        // Saved before any prompt was ticked (or from before prompts defaulted
        // to selected): fall back to the same all-selected default.
        const defaults = selectAllPrompts(savedState.generatedTopics);
        setSelectedPrompts(defaults);
        if (!savedState.selectedTopics?.length) setSelectedTopics(new Set(defaults.keys()));
      }

      // Restore competitors from saved state
      const competitorsFromState: WizardCompetitor[] = Array.isArray(savedState.allCompetitors)
        ? savedState.allCompetitors.map(toWizardCompetitor).filter((c: WizardCompetitor | null): c is WizardCompetitor => !!c)
        : [];

      // Also load existing competitors from ai_competitors table
      if (currentWorkspace?.id) {
        try {
          const { data: existingCompetitors, error: competitorsError } = await fetchActiveCompetitors(currentWorkspace.id);

          if (competitorsError) {
            posthog.captureException(competitorsError, { source: 'onboarding-load-competitors' });
          } else if (existingCompetitors && existingCompetitors.length > 0) {
            // Merge with competitors from saved state, avoiding duplicates
            const mergedCompetitors = [...competitorsFromState];
            existingCompetitors.forEach((existing) => {
              const exists = mergedCompetitors.some(c => c.domain && c.domain.toLowerCase() === existing.domain.toLowerCase());
              if (!exists) {
                mergedCompetitors.push({
                  name: existing.name || existing.domain,
                  domain: existing.domain,
                  url: existing.website || `https://${existing.domain}`
                });
              }
            });

            setAllCompetitors(mergedCompetitors);

            // Auto-select existing competitors that were previously saved
            const existingIndices = new Set<number>();
            mergedCompetitors.forEach((comp, idx) => {
              const isExisting = existingCompetitors.some((ec) =>
                ec.domain.toLowerCase() === (comp.domain || '').toLowerCase()
              );
              if (isExisting) {
                existingIndices.add(idx);
              }
            });

            // Merge with saved selected competitors
            if (savedState.selectedCompetitors) {
              const savedSelected = new Set<number>(savedState.selectedCompetitors.map((idx: unknown) => Number(idx)));
              savedSelected.forEach(idx => existingIndices.add(idx));
              setSelectedCompetitors(existingIndices);
            } else {
              setSelectedCompetitors(existingIndices);
            }
          } else {
            // No existing competitors in DB, use saved state only
            if (competitorsFromState.length > 0) {
              setAllCompetitors(competitorsFromState);
            }
            if (savedState.selectedCompetitors) {
              setSelectedCompetitors(new Set(savedState.selectedCompetitors));
            }
          }
        } catch (error) {
          posthog.captureException(error, { source: 'onboarding-load-competitors' });
          // Fallback to saved state only
          if (competitorsFromState.length > 0) {
            setAllCompetitors(competitorsFromState);
          }
          if (savedState.selectedCompetitors) {
            setSelectedCompetitors(new Set(savedState.selectedCompetitors));
          }
        }
      } else {
        // No workspace yet, use saved state only
        if (competitorsFromState.length > 0) {
          setAllCompetitors(competitorsFromState);
        }
        if (savedState.selectedCompetitors) {
          setSelectedCompetitors(new Set(savedState.selectedCompetitors));
        }
      }
    }
  } catch (error) {
    posthog.captureException(error, { source: 'onboarding-load-progress' });
  } finally {
    setStateLoaded(true);
  }
}
