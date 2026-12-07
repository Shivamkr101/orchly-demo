/**
 * Saving the wizard's progress to organizations.onboarding_state (form fields, generated prompts,
 * selections and the cached homepage scrape), with the last completed step's key, so the wizard
 * survives reloads and re-logins (see loadSavedState). Also the one homepage scrape the topics step reads.
 */
import type { WizardState } from '../useWizardState';
import { legacyStepNumber } from '../step-order';
import { fetchOnboardingState, fetchUserOrgId, writeOnboardingState } from '../data';
import posthog from 'posthog-js';

export function createPersistenceActions(s: WizardState) {
  const {
    user, data, currentWorkspace, scrapeInFlightRef, isPreScraping, setIsPreScraping,
    userType, agencyName, agencyWebsite, generatedTopics, discovery, selectedTopics, selectedPrompts,
    allCompetitors, selectedCompetitors,
  } = s;

  /**
   * Single onboarding scrape path. Returns the stored page HTML, scraping once via the
   * scrape route (JS rendering + bot bypass) and caching it in onboarding_state if absent.
   * The topic and prompt generators call this rather than scraping, so they always receive content.
   */
  const ensureScrapedContent = async (organizationId: string): Promise<string | null> => {
    // Dedupe concurrent callers so we never scrape the same site twice: the first call wins, the rest await its result.
    if (scrapeInFlightRef.current) return scrapeInFlightRef.current;
    const run = doEnsureScrapedContent(organizationId);
    scrapeInFlightRef.current = run;
    try {
      return await run;
    } finally {
      scrapeInFlightRef.current = null;
    }
  };

  const doEnsureScrapedContent = async (organizationId: string): Promise<string | null> => {
    // 1) Reuse cached content
    try {
      const existing = (await fetchOnboardingState(organizationId))?.scrapedContent;
      if (existing && existing.length > 0) return existing;
    } catch {
      // Unreadable cache: scrape again below.
    }

    // 2) Scrape once via the scrape route, then cache
    if (!data.companyUrl) return null;
    try {
      const res = await fetch('/api/onboarding/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: data.companyUrl, workspaceId: currentWorkspace?.id }),
      });
      if (!res.ok) return null;
      const json = await res.json();
      const content: string | undefined = json?.scrapedContent;
      if (!content) return null;

      const currentState = await fetchOnboardingState(organizationId);
      // cached for the topic and prompt generators to reuse
      await writeOnboardingState(organizationId, { ...currentState, scrapedContent: content, scrapedAt: new Date().toISOString() });
      return content;
    } catch (e) {
      posthog.captureException(e, { source: 'onboarding-scrape' });
      return null;
    }
  };

  // Warms the homepage text the topics step needs, in the background after the workspace exists.
  const preScrapeWebsite = async () => {
    if (!data.companyUrl || !user?.id || isPreScraping) {
      return;
    }

    setIsPreScraping(true);
    try {
      const organizationId = await fetchUserOrgId(user.id);

      if (!organizationId) {
        throw new Error('No organization found');
      }

      // Warms the homepage text the topics step needs. Brand Brain reads the site on its own, server side.
      await ensureScrapedContent(organizationId);
    } catch (error) {
      posthog.captureException(error, { source: 'onboarding-pre-scrape' });
    } finally {
      setIsPreScraping(false);
    }
  };

  /** Save the wizard's state with `stepKey` as the last completed step. Never throws. */
  const saveOnboardingState = async (stepKey: string) => {
    if (!user) return;

    try {
      const organizationId = await fetchUserOrgId(user.id);

      if (!organizationId) return;

      // Get current onboarding_state to preserve scrapedContent
      const currentState = await fetchOnboardingState(organizationId);

      // Serialize selected prompts map to object for JSON storage
      const serializedPrompts: Record<string, number[]> = {};
      selectedPrompts.forEach((value, key) => {
        serializedPrompts[key.toString()] = Array.from(value);
      });

      const stateToSave = {
        companyName: data.companyName,
        companyUrl: data.companyUrl,
        discoverySource: data.discoverySource,
        discoveryPlatform: data.discoveryPlatform,
        discoveryDetail: data.discoveryDetail,
        primaryMarket: data.primaryMarket,
        primaryLanguage: data.primaryLanguage,
        userType,
        agencyName: userType === 'agency' ? agencyName : undefined,
        agencyWebsite: userType === 'agency' ? agencyWebsite : undefined,
        generatedTopics,
        discovery,
        selectedTopics: Array.from(selectedTopics),
        selectedPrompts: serializedPrompts,
        allCompetitors,
        selectedCompetitors: Array.from(selectedCompetitors),
        scrapedContent: currentState.scrapedContent || '',
        scrapedAt: currentState.scrapedAt || null,
        onboarding_current_step_key: stepKey,
      };

      await writeOnboardingState(organizationId, stateToSave, legacyStepNumber(stepKey));
    } catch (error) {
      // Losing a save costs a resume point, not the step the user is on.
      posthog.captureException(error, { source: 'onboarding-save-progress' });
    }
  };

  return { ensureScrapedContent, preScrapeWebsite, saveOnboardingState };
}
