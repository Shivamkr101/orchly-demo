'use client';

/**
 * The onboarding wizard: the registered steps in a modal, resumable across reloads. The pieces live
 * beside it (`registry`, `data`, `useWizardState`, `actions/`, `load-saved-state`, `steps/`); this
 * file wires them together and owns the effects, in the order they must run.
 */
import React, { useEffect, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { COUNTRY_OPTIONS } from '@/lib/constants/countries';
import { LANGUAGE_OPTIONS } from '@/lib/constants/languages';
import { OnboardingFrame } from './OnboardingFrame';
import type { OnboardingArtContext } from './OnboardingArt';
import { onboardingStepList } from './community-steps';
import { previewStepKey } from './step-order';
import { useWizardState } from './useWizardState';
import { buildWizardActions, type Wizard } from './actions';
import { loadSavedState } from './load-saved-state';

/** `initialStep` is the dev preview's `?step=`: a step key or a 1-based position. */
export default function StepWizardPopup({ initialStep }: { initialStep?: string } = {}) {
  // Every registration has run by the time the wizard mounts (ee/client loads with the providers).
  const steps = useMemo(() => onboardingStepList(), []);
  const order = useMemo(() => steps.map((step) => step.key), [steps]);

  const state = useWizardState();
  const actions = buildWizardActions(state, steps);
  const w: Wizard = { ...state, ...actions };
  const {
    user, currentWorkspace, currentStepKey, setCurrentStepKey, isLoading, stateLoaded, data, setData, userType,
    agencyName, agencyWebsite, generatedTopics, selectedPrompts, topicsError, discovery, allCompetitors,
    selectedCompetitors, gscConnected, gscConnectionCheckedRef, sitemapManuallyEdited, didLoadStateRef,
    workspaceEnsuredRef,
  } = state;
  const { ensureWorkspace, checkGscConnection, generateTopics, handleBackClick } = actions;

  const stepIndex = Math.max(0, order.indexOf(currentStepKey));
  const step = steps[stepIndex];
  const onBrandStep = currentStepKey === 'brand_website';

  // Suggest the conventional sitemap URL as the website is typed, until the user edits it.
  useEffect(() => {
    if (data.companyUrl && onBrandStep && !sitemapManuallyEdited) {
      let url = data.companyUrl.trim();
      if (url && !url.startsWith('http://') && !url.startsWith('https://')) {
        url = `https://${url}`;
      }
      url = url.replace(/\/$/, '');
      if (url) {
        setData(prev => ({ ...prev, sitemapUrl: `${url}/sitemap.xml` }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.companyUrl, onBrandStep, sitemapManuallyEdited]);

  /*
   * Load the saved state exactly once, when `user` first becomes available. The auth store replaces
   * the user object on every onAuthStateChange, including TOKEN_REFRESHED on tab refocus; loading
   * again then would overwrite unsaved step state (fresh competitors, selections) with the last save.
   */
  useEffect(() => {
    if (user && !didLoadStateRef.current) {
      didLoadStateRef.current = true;
      loadSavedState(state, order);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // The topics step generates its prompts on arrival.
  useEffect(() => {
    if (currentStepKey === 'topics' && !discovery && !isLoading && !topicsError && currentWorkspace?.id) {
      generateTopics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStepKey, currentWorkspace?.id, topicsError]);

  // Resolve (or heal) the workspace as soon as the brand step is shown, so the GSC and Continue
  // buttons work even if the signup trigger lagged or bailed. Once per mount.
  useEffect(() => {
    if (!onBrandStep || !user?.id || workspaceEnsuredRef.current) return;
    workspaceEnsuredRef.current = true;
    if (currentWorkspace?.id) return;
    // A failure here is retried by the action that needs the workspace.
    ensureWorkspace().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onBrandStep, user?.id, currentWorkspace?.id]);

  // On the brand step, detect an already-connected GSC (e.g. back from the OAuth round-trip) and
  // load the site list so the picker can render. Once per mount.
  useEffect(() => {
    if (!onBrandStep || !user?.id || gscConnectionCheckedRef.current) return;
    gscConnectionCheckedRef.current = true;
    checkGscConnection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onBrandStep, user?.id, currentWorkspace?.id]);

  // Dev preview (OnboardingGuard, `?onboarding=1&step=`): land on the asked-for step once the
  // saved-state resume has finished, so the preview wins without the resume logic being touched.
  useEffect(() => {
    if (initialStep == null) return;
    setCurrentStepKey(previewStepKey(order, initialStep));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStep, stateLoaded]);

  // The brand's favicon, withheld on the first step where the website is still being typed.
  const brandFaviconUrl = stepIndex > 0 && data.companyUrl
    ? `https://www.google.com/s2/favicons?domain=${data.companyUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}&sz=32`
    : null;

  const renderFooterButtons = () => {
    if (step.footer === false) return null;
    return (
      <div className="flex gap-3">
        {stepIndex > 0 && (
          <Button variant="secondary" onClick={handleBackClick} className="min-w-25" disabled={isLoading}>
            Back
          </Button>
        )}
        <Button onClick={() => step.onContinue(w)} disabled={isLoading || !step.canContinue(w)} className="min-w-35">
          {step.continueLabel(w)}
        </Button>
      </div>
    );
  };

  const renderStepContent = () => {
    if (!stateLoaded) {
      return (
        <div className="flex h-full min-h-100 flex-col items-center justify-center gap-3 text-sm text-foreground-secondary">
          <Spinner />
          Loading your progress...
        </div>
      );
    }
    const busy = step.busy?.(w);
    if (busy) return busy;
    const StepComponent = step.component;
    return <StepComponent w={w} brandFaviconUrl={brandFaviconUrl} />;
  };

  /*
   * What the illustration beside the step shows, read straight off the state the steps keep so the
   * picture cannot drift from the form. The favicon is derived here rather than reused from
   * brandFaviconUrl, which is withheld on the first step, because the point of the panel there is
   * that the brand mark appears the moment the domain is typed. The workspace (created on the first
   * step) stands in when `data` has not been rehydrated, so a resumed session still shows its brand.
   */
  const artName = data.companyName || currentWorkspace?.primary_brand_name || currentWorkspace?.name || '';
  const artUrl = data.companyUrl || currentWorkspace?.primary_brand_domain || currentWorkspace?.company_url || '';
  const artDomain = artUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const artContext: OnboardingArtContext = {
    userType,
    agencyName,
    agencyWebsite,
    companyName: artName,
    companyUrl: artUrl,
    faviconUrl: artDomain ? `https://www.google.com/s2/favicons?domain=${artDomain}&sz=64` : null,
    gscConnected,
    market: COUNTRY_OPTIONS.find((c) => c.value === data.primaryMarket)?.label,
    language: LANGUAGE_OPTIONS.find((l) => l.value === data.primaryLanguage)?.label,
    topicCount: generatedTopics.length,
    promptCount: Array.from(selectedPrompts.values()).reduce((n, set) => n + set.size, 0),
    competitors: Array.from(selectedCompetitors)
      .map((i) => allCompetitors[i])
      .filter(Boolean)
      .map((c) => ({ name: c?.name, domain: c?.domain || c?.website })),
  };

  return (
    <OnboardingFrame
      step={stepIndex + 1}
      total={steps.length}
      stepKey={step.key}
      title={
        /* The brand is named in the question itself on the steps that are about it, so the reader
           can see the work is being done for them and not in the abstract. */
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {step.question || step.name}
          {step.namesBrand && brandFaviconUrl && data.companyName && (
            <>
              <span>for</span>
              <img
                src={brandFaviconUrl}
                alt=""
                className="size-5 shrink-0 rounded-sm"
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
              />
              <span>{data.companyName}</span>
            </>
          )}
        </span>
      }
      description={step.subtext || step.description}
      art={step.showsArt?.(w) === false ? null : artContext}
      footerRight={renderFooterButtons()}
    >
      {renderStepContent()}
    </OnboardingFrame>
  );
}
