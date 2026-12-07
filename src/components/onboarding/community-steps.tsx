'use client';

/**
 * The community edition's onboarding steps. Orchly Cloud adds its own through `onboardingSteps`
 * (ee/onboarding.ts); `onboardingStepList()` is the order the wizard runs.
 */
import { BuildingOffice2Icon, GlobeAltIcon, HashtagIcon, UsersIcon } from '@heroicons/react/24/solid';
import { DiscoveryAnalysis } from '@/components/ai-visibility/discovery/DiscoveryAnalysis';
import { onboardingSteps, type OnboardingStep } from './registry';
import { COMMUNITY_STEP_KEYS, orderSteps, type CommunityStepKey } from './step-order';
import { continueCompetitors, continueMarketLanguage, continueTopics } from './actions/continue';
import { BrandWebsiteStep } from './steps/BrandWebsiteStep';
import { MarketLanguageStep } from './steps/MarketLanguageStep';
import { TopicsStep } from './steps/TopicsStep';
import { CompetitorsStep } from './steps/CompetitorsStep';

const COMMUNITY_STEPS: Record<CommunityStepKey, OnboardingStep> = {
  brand_website: {
    key: 'brand_website',
    name: 'Brand',
    label: 'Brand',
    icon: BuildingOffice2Icon,
    description: 'Tell us about your brand',
    question: 'Welcome to Orchly AI 👋',
    subtext: 'Connect Google Search Console or add your website to get started',
    component: BrandWebsiteStep,
    canContinue: ({ data, userType, agencyName, agencyWebsite }) => {
      // The website comes from a selected GSC site or manual entry; both set companyUrl.
      const brand = !!data.companyName?.trim() && !!data.companyUrl?.trim();
      if (userType === 'agency') return brand && !!agencyName?.trim() && !!agencyWebsite?.trim();
      return brand;
    },
    continueLabel: ({ isLoading }) => (isLoading ? 'Saving...' : 'Continue'),
    onContinue: (w) => w.handleCompanyInfoSubmit(),
  },
  market_language: {
    key: 'market_language',
    name: 'Market & Language',
    label: 'Market & Language',
    icon: GlobeAltIcon,
    description: 'Your target market and language',
    question: 'Where do you compete?',
    subtext: 'We use this to generate topics, prompts and keywords tailored to your market',
    component: MarketLanguageStep,
    canContinue: ({ data }) => !!data.primaryMarket && !!data.primaryLanguage,
    continueLabel: ({ isLoading }) => (isLoading ? 'Continuing...' : 'Continue'),
    onContinue: continueMarketLanguage,
  },
  topics: {
    key: 'topics',
    name: 'Topics & Prompts',
    label: 'Topics & Prompts',
    icon: HashtagIcon,
    description: 'Research topics and prompts',
    question: 'Select topics and prompts to track',
    subtext: 'Monitor your brand presence across different topics in AI search platforms',
    component: TopicsStep,
    canContinue: ({ drafts }) => drafts.savable.length > 0,
    continueLabel: ({ isLoading }) => (isLoading ? 'Saving topics & prompts...' : 'Continue'),
    onContinue: continueTopics,
    namesBrand: true,
    // The prompt review is wide; it takes the whole dialog once there is one.
    showsArt: ({ discovery }) => !discovery,
    busy: ({ isLoading, discovery, topicsError, data, discoveryProgress }) =>
      isLoading && !discovery && !topicsError ? (
        <DiscoveryAnalysis
          title={`Finding prompts for ${data.companyName || 'your site'}`}
          note="Reading your site and the searches that reach it. Usually under a minute."
          events={discoveryProgress.events}
        />
      ) : null,
  },
  competitors: {
    key: 'competitors',
    name: 'Competitors',
    label: 'Competitors',
    icon: UsersIcon,
    description: 'Identify competitors',
    question: 'Choose Your Competitors',
    subtext: 'Compare your visibility in AI search against brands that matter most',
    component: CompetitorsStep,
    canContinue: () => true,
    continueLabel: ({ isLoading }) => (isLoading ? 'Saving...' : 'Continue'),
    onContinue: continueCompetitors,
    namesBrand: true,
  },
};

/** Every registered step, in the order the wizard runs them. */
export function onboardingStepList(): OnboardingStep[] {
  return orderSteps(COMMUNITY_STEP_KEYS.map((key) => COMMUNITY_STEPS[key]), onboardingSteps.list());
}
