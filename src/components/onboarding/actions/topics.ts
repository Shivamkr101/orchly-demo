import type { WizardState } from '../useWizardState';
import { FREE_PLAN_PROMPT_LIMIT } from '../config';
import { legacyStepNumber, previousStepKey } from '../step-order';
import { errorMessage } from '@/lib/errors';
import { fetchOnboardingState, fetchUserOrgId, writeOnboardingState } from '../data';
import { streamDiscovery } from '@/components/ai-visibility/discovery/DiscoveryAnalysis';
import { draftsFromResult } from '@/components/ai-visibility/discovery/drafts';

type EnsureScrapedContent = (organizationId: string) => Promise<string | null>;

/*
 * The topics step's prompts come from prompt discovery (POST /api/ai-visibility/discovery): the same engine
 * as "Research with Orchly AI" on the Prompts page, with onboarding's defaults. The brand is passed
 * in because the workspace has no stored brand yet, and without it no branded prompt can be written.
 *
 * Discovery does not find competitors, so the fast topics-only generator runs beside it for the
 * competitors step alone, unawaited.
 */
export function createTopicActions(s: WizardState, ensureScrapedContent: EnsureScrapedContent, order: readonly string[]) {
  const {
    user, data, currentWorkspace, allCompetitors, setAllCompetitors, setIsLoading, setTopicsError,
    setDiscoveryError, setDiscovery, discoveryProgress, drafts,
  } = s;

  const generateTopics = async () => {
    setIsLoading(true);
    setTopicsError(false);
    setDiscoveryError(null);
    discoveryProgress.clear();
    try {
      if (!user) throw new Error('User not authenticated');
      if (!currentWorkspace?.id) throw new Error('No workspace found');
      if (!data.companyUrl || !data.companyName) throw new Error('Company information is required');

      const organizationId = await fetchUserOrgId(user.id);
      if (!organizationId) throw new Error('No organization found');

      // A site can refuse automated reads; discovery then works from the brand name and domain alone.
      const scraped = await ensureScrapedContent(organizationId);

      if (allCompetitors.length === 0 && scraped) {
        fetch('/api/ai-visibility/topics/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: data.companyUrl,
            companyName: data.companyName,
            workspaceId: currentWorkspace.id,
            mode: 'topics-only',
            scrapedContent: scraped,
            language: data.primaryLanguage || 'en',
            country: data.primaryMarket || 'US',
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            if (Array.isArray(j?.competitors) && j.competitors.length) {
              setAllCompetitors((prev) => (prev.length ? prev : j.competitors));
            }
          })
          .catch(() => { /* competitors can still be added by hand on their step */ });
      }

      // Streamed, so the wait shows what the engine is actually doing.
      const result = await streamDiscovery({
        workspace_id: currentWorkspace.id,
        stage: 'prompts',
        topic_count: 3,
        count: FREE_PLAN_PROMPT_LIMIT,
        markets: [{ country: data.primaryMarket || 'US', language: data.primaryLanguage || 'en' }],
        site_content: scraped ?? undefined,
        brand: { name: data.companyName, domain: data.companyUrl },
      }, discoveryProgress.push);

      setDiscovery(result);
      drafts.reset(draftsFromResult(result));

      // Kept with the rest of onboarding's state, so a reload lands back on this review: the step
      // before it is recorded as the last one completed.
      const before = previousStepKey(order, 'topics') ?? 'market_language';
      const currentState = await fetchOnboardingState(organizationId);
      await writeOnboardingState(organizationId, {
        ...currentState,
        primaryMarket: data.primaryMarket,
        primaryLanguage: data.primaryLanguage,
        discovery: result,
        ...(scraped && { scrapedContent: scraped, scrapedAt: new Date().toISOString() }),
        onboarding_current_step_key: before,
      }, legacyStepNumber(before));
    } catch (error) {
      setTopicsError(true);
      setDiscoveryError(errorMessage(error, 'Something went wrong reading your site. Try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  return { generateTopics };
}
