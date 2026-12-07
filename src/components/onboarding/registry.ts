/**
 * What a step of the onboarding wizard is, and the registries Orchly Cloud and paid features extend
 * it through from ee/onboarding.ts: extra steps, work to start after a step, and resume checks.
 */
import type { ComponentType, ReactNode } from 'react';
import type { useRouter } from 'next/navigation';
import { createRegistry } from '@/lib/edition/registry';
import type { StepInsertion } from './step-order';
import type { Wizard } from './actions';

export interface StepProps {
  w: Wizard;
  /** The brand's favicon, once there is a website to take it from. */
  brandFaviconUrl: string | null;
}

export interface OnboardingStep {
  key: string;
  name: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  description: string;
  question: string;
  subtext: string;
  component: ComponentType<StepProps>;
  canContinue(w: Wizard): boolean;
  continueLabel(w: Wizard): string;
  /** Save the step, then call `w.completeStep(key)`, which advances or finishes onboarding. */
  onContinue(w: Wizard): Promise<void>;
  /** False when the step brings its own buttons and the footer's Back and Continue would compete. */
  footer?: boolean;
  /** The title ends with "for <brand>" once the brand is known. */
  namesBrand?: boolean;
  /** Whether the illustration pane is shown; it is by default. */
  showsArt?(w: Wizard): boolean;
  /** Shown in place of the step while it works on something the step cannot show yet. */
  busy?(w: Wizard): ReactNode | null;
}

/** Steps added to the community ones, each placed after a step key. */
export const onboardingSteps = createRegistry<StepInsertion<OnboardingStep>>();

interface ResumeContext {
  userId: string;
  organizationId: string;
  org: { company_name: string | null; company_url: string | null };
  router: ReturnType<typeof useRouter>;
}

export interface OnboardingHooks {
  /** A step was completed. Fire and forget: it must not hold up the wizard. */
  afterStep?(key: string, ctx: { workspaceId: string | null }): void;
  /**
   * Runs when the wizard reopens on an organization that has not finished onboarding. Returns true
   * when it finished onboarding itself and sent the user on, so the wizard should not resume.
   */
  resume?(ctx: ResumeContext): Promise<boolean>;
}

export const onboardingHooks = createRegistry<OnboardingHooks>();
