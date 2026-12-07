/**
 * Moving through the steps (Back, and completing a step: next step or finish), and the Continue
 * handlers of the community steps. Each handler saves its step, then calls `completeStep`.
 */
import { toast } from '@/components/ui/toast';
import { errorMessage } from '@/lib/errors';
import type { WizardState } from '../useWizardState';
import type { Wizard } from '.';
import { onboardingHooks, type OnboardingStep } from '../registry';
import { nextStepKey, previousStepKey } from '../step-order';
import { fetchWorkspaceOrgId, upsertBrandProfile } from '../data';
import { completeOnboarding, completionFields } from './complete';
import posthog from 'posthog-js';

export function createStepActions(
  s: WizardState,
  steps: readonly OnboardingStep[],
  saveOnboardingState: (stepKey: string) => Promise<void>,
) {
  const { currentStepKey, setCurrentStepKey, currentWorkspace, user, router, data, userType, agencyName } = s;
  const order = steps.map((step) => step.key);

  const handleBackClick = () => {
    const previous = previousStepKey(order, currentStepKey);
    if (previous) setCurrentStepKey(previous);
  };

  /** Onboarding is done after the last registered step: the organization is marked complete. */
  const finishOnboarding = async () => {
    const organizationId = currentWorkspace?.id ? await fetchWorkspaceOrgId(currentWorkspace.id) : null;
    if (!user || !currentWorkspace || !organizationId) {
      toast.error('Error', { description: 'Your workspace could not be found. Please refresh and try again.' });
      return;
    }
    const done = await completeOnboarding({
      organizationId,
      userId: user.id,
      fields: completionFields(data, { userType, agencyName }),
      router,
      slug: currentWorkspace.slug,
    });
    if (!done) toast.error('Error', { description: 'Could not finish setting up. Please try again.' });
  };

  /** Record `key` as completed, then show the next registered step, or finish onboarding after the last. */
  const completeStep = async (key: string) => {
    for (const hooks of onboardingHooks.list()) hooks.afterStep?.(key, { workspaceId: currentWorkspace?.id ?? null });
    await saveOnboardingState(key);
    const next = nextStepKey(order, key);
    if (next) setCurrentStepKey(next);
    else await finishOnboarding();
  };

  return { handleBackClick, completeStep };
}

/** Market & Language, kept on the brand profile. */
export async function continueMarketLanguage(w: Wizard) {
  const { data, currentWorkspace, setIsLoading, completeStep } = w;
  if (!data.primaryMarket || !data.primaryLanguage) {
    toast.error('Missing information', { description: 'Please choose your target market and language.' });
    return;
  }
  setIsLoading(true);
  try {
    if (currentWorkspace?.id) {
      const { error } = await upsertBrandProfile({
        workspace_id: currentWorkspace.id,
        primary_market: data.primaryMarket,
        primary_language: data.primaryLanguage,
      });
      if (error) posthog.captureException(error, { source: 'onboarding-market-language' });
    }
    await completeStep('market_language');
  } finally {
    setIsLoading(false);
  }
}

/** Topics & Prompts: the chosen prompts are tracked from here on. */
export async function continueTopics(w: Wizard) {
  const { drafts, data, currentWorkspace, setIsLoading, completeStep } = w;
  const chosen = drafts.savable;
  const topicName = new Map(drafts.topics.map((t) => [t.key, t.name]));
  if (chosen.length === 0) {
    toast.error('No prompts selected', { description: 'Please select at least one prompt.' });
    return;
  }
  setIsLoading(true);
  try {
    if (!currentWorkspace?.id) {
      toast.error('Workspace not found', { description: 'Please refresh and try again.' });
      return;
    }
    // One call: the server replaces topics and prompts, stores intent and tags, seeds the own brand
    // and starts the first runs.
    const saveRes = await fetch('/api/onboarding/topics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: currentWorkspace.id,
        country: data.primaryMarket || 'US',
        prompts: chosen.map((r) => ({
          topic: topicName.get(r.topicKey) || 'General',
          text: r.text.trim(),
          country: r.country,
          intent: r.intent ?? undefined,
          intent_edited: r.intentEdited,
          branding: r.branding ?? undefined,
          branding_edited: r.brandingEdited,
          tags: r.tags,
        })),
      }),
    });
    if (!saveRes.ok) {
      const err: { error?: string } = await saveRes.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to save topics and prompts');
    }
    await completeStep('topics');
  } catch (error) {
    toast.error('Failed to save', { description: errorMessage(error, 'Please try again.') });
  } finally {
    setIsLoading(false);
  }
}

/** Competitors. Saving them is best effort: they can be added later, so a failure does not block. */
export async function continueCompetitors(w: Wizard) {
  const { currentWorkspace, selectedCompetitors, allCompetitors, setIsLoading, completeStep } = w;
  setIsLoading(true);
  try {
    if (currentWorkspace?.id) {
      const competitors = Array.from(selectedCompetitors)
        .map((idx) => {
          const competitor = allCompetitors[idx];
          if (!competitor) return null;
          return {
            name: competitor.name || competitor.domain || '',
            domain: competitor.domain || '',
            website: competitor.url || competitor.website || `https://${competitor.domain ?? ''}`,
          };
        })
        .filter(Boolean);

      try {
        const res = await fetch('/api/onboarding/competitors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace_id: currentWorkspace.id, competitors }),
        });
        if (!res.ok) {
          toast('Warning', { description: 'Could not save competitors. You can add them later.' });
        }
      } catch (e) {
        posthog.captureException(e, { source: 'onboarding-competitors' });
      }
    }
    await completeStep('competitors');
  } catch (error) {
    toast.error('Error', { description: errorMessage(error, 'Could not save competitors. Please try again.') });
  } finally {
    setIsLoading(false);
  }
}
