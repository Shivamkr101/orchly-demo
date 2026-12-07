'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useAuthStore } from '@/stores/auth-store';
import { useSubscriptionData } from '@/hooks/useSubscriptionData';
import { supabase } from '@/lib/supabase';
import { isCloud } from '@/lib/edition';
import { readOnboardingCache, writeOnboardingCache } from '@/lib/onboarding-cache';

// Lazy-load the popup: only paid/complete users (the majority) never download it.
const StepWizardPopup = dynamic(
  () => import('@/components/onboarding/StepWizardPopup'),
  { ssr: false }
);

// Pages that don't require auth / onboarding.
const PUBLIC_PATHS = ['/signin', '/signup', '/auth'];

/** Orchly Cloud only: whether the organization needs a plan (no subscription and no running trial). */
function useCloudPlanGate() {
  const subData = useSubscriptionData();
  return { loading: subData.loading, needsPlan: subData.shouldRedirectToBilling };
}

/** The community edition has no plans, so nothing to wait for and nothing to buy. */
function useNoPlanGate() {
  return { loading: false, needsPlan: false };
}

// Chosen once per build, so every render calls the same hook.
const usePlanGate = isCloud ? useCloudPlanGate : useNoPlanGate;

/**
 * Single global access gate, mounted once at the root layout so it covers every authenticated route,
 * including '/'. One source of truth for "can this user use the app":
 *   - onboarding: organizations.ai_onboarding_complete (JWT fast-path, then cache, then DB)
 *   - Orchly Cloud only, plan or trial: useSubscriptionData (get_organization_subscription_data)
 *
 * Non-blocking: children always render. The popup is layered on top only once every signal has
 * resolved, so the modal never flashes on a paid or already-onboarded account.
 */
export function OnboardingGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuthStore();
  const planGate = usePlanGate();

  // null = not yet determined; true/false = resolved.
  const [onboardingComplete, setOnboardingComplete] = useState<boolean | null>(null);

  /*
   * Dev-only preview of the onboarding flow.
   *
   * `?onboarding=1` forces the popup open and `&step=topics` (a step key, or a 1-based position)
   * opens it on that step, so the screens can
   * be looked at on an account that finished onboarding long ago, which is every account anyone
   * builds on. Read in an effect rather than during render because this component is server
   * rendered at the root layout and window.location is not available there.
   *
   * Never in production: it only ever FORCES the modal (it cannot skip onboarding for anyone), but
   * the steps behind it do real writes, and a URL that restarts a live customer's setup is not
   * worth the convenience.
   */
  const [previewStep, setPreviewStep] = useState<string | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    const q = new URLSearchParams(window.location.search);
    // Sticky once on. The app redirects on first paint (a bare /{slug} resolves to a workspace),
    // and that navigation drops the query string, which would otherwise close the preview a second
    // after it opened. A reload without the parameter still starts clean.
    if (!q.has('onboarding')) return;
    setPreviewStep(q.get('step') || '1');
  }, [pathname]);

  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (isPublic || authLoading) return;
    if (!user) {
      setOnboardingComplete(null);
      return;
    }

    let cancelled = false;

    const resolve = async () => {
      // 1. JWT fast-path (instant, no query).
      if (user.app_metadata?.onboarding_complete === true) {
        if (!cancelled) setOnboardingComplete(true);
        return;
      }

      // 2. localStorage cache (instant, no query).
      const cached = readOnboardingCache(user.id);
      if (cached !== null) {
        if (!cancelled) setOnboardingComplete(cached);
        return;
      }

      // 3. Database (authoritative).
      try {
        const { data } = await supabase
          .from('organization_members')
          .select('organization:organizations(ai_onboarding_complete)')
          .eq('user_id', user.id)
          .limit(1)
          .single();

        const isComplete = data?.organization?.ai_onboarding_complete || false;

        writeOnboardingCache(user.id, isComplete);

        if (!cancelled) setOnboardingComplete(isComplete);
      } catch {
        // Fail open: never trap the user behind a modal on a transient error.
        if (!cancelled) setOnboardingComplete(true);
      }
    };

    resolve();
    return () => {
      cancelled = true;
    };
  }, [user, authLoading, isPublic]);

  // Wait for every signal so the modal never flashes on a complete or paid account.
  const settled =
    !isPublic && !authLoading && !!user && !planGate.loading && onboardingComplete !== null;
  const needsOnboarding = onboardingComplete === false;
  const showPopup = previewStep !== null || (settled && (needsOnboarding || planGate.needsPlan));

  return (
    <>
      {children}
      {showPopup && <StepWizardPopup initialStep={previewStep ?? undefined} />}
    </>
  );
}
