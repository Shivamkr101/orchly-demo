'use client';

/**
 * Everything the onboarding wizard holds while it runs: the step, the form, the GSC picker, the
 * discovery run and drafts, and the competitor list. The steps and the actions read and write it
 * through the object this returns.
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSimpleWorkspaceSlug } from '@/hooks/useSimpleWorkspaceSlug';
import { useAuthStore } from '@/stores/auth-store';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { useDiscoveryProgress } from '@/components/ai-visibility/discovery/DiscoveryAnalysis';
import { usePromptDrafts } from '@/components/ai-visibility/discovery/drafts';
import type { DiscoveryResult } from '@/lib/prompt-discovery/types';
import type { OnboardingData, SavedTopic, WizardCompetitor } from './config';
import { COMMUNITY_STEP_KEYS } from './step-order';

export function useWizardState() {
  const router = useRouter();
  const { user } = useAuthStore();
  const { currentWorkspace, loadWorkspaces } = useWorkspaceStore();
  const workspaceSlug = useSimpleWorkspaceSlug();

  // Resume (loadSavedState) or the dev preview moves this once the saved state is read.
  const [currentStepKey, setCurrentStepKey] = useState<string>(COMMUNITY_STEP_KEYS[0]);
  const [isLoading, setIsLoading] = useState(false);
  const [stateLoaded, setStateLoaded] = useState(false);

  const [data, setData] = useState<OnboardingData>({
    companyName: '',
    companyUrl: '',
    sitemapUrl: '',
    discoverySource: '',
    discoveryPlatform: '',
    discoveryDetail: '',
    primaryMarket: 'US',
    primaryLanguage: 'en'
  });

  // User type: 'brand' or 'agency'
  const [userType, setUserType] = useState<'brand' | 'agency'>('brand');
  const [agencyName, setAgencyName] = useState('');
  const [agencyWebsite, setAgencyWebsite] = useState('');

  const [orgId, setOrgId] = useState<string | null>(null);

  // Shared in-flight onboarding scrape, so concurrent generators reuse one scrape
  const scrapeInFlightRef = useRef<Promise<string | null> | null>(null);
  const [customCompetitorName, setCustomCompetitorName] = useState('');
  const [customCompetitorUrl, setCustomCompetitorUrl] = useState('');
  const [generatedTopics, setGeneratedTopics] = useState<SavedTopic[]>([]);
  const [selectedTopics, setSelectedTopics] = useState<Set<number>>(new Set());
  const [selectedPrompts, setSelectedPrompts] = useState<Map<number, Set<number>>>(new Map());
  const [topicsError, setTopicsError] = useState(false);
  // The topics step: the discovery run, its live progress and the draft prompts (components/ai-visibility/discovery).
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const discoveryProgress = useDiscoveryProgress();
  const drafts = usePromptDrafts();
  const [allCompetitors, setAllCompetitors] = useState<WizardCompetitor[]>([]);
  const [selectedCompetitors, setSelectedCompetitors] = useState<Set<number>>(new Set());
  const [gscConnected, setGscConnected] = useState(false);
  const [gscConnecting, setGscConnecting] = useState(false);
  // The brand_website step: the verified GSC site list, the chosen property (raw GSC form, e.g.
  // `sc-domain:example.com`), whether we're loading the list, and whether the user has opted to
  // type the website manually instead of connecting GSC.
  const [gscSites, setGscSites] = useState<string[]>([]);
  const [gscSelectedSite, setGscSelectedSite] = useState<string | null>(null);
  const [gscLoadingSites, setGscLoadingSites] = useState(false);
  const [gscSavingSite, setGscSavingSite] = useState(false);
  const [showManualUrl, setShowManualUrl] = useState(false);
  const gscConnectionCheckedRef = useRef(false);

  // Track if user has manually edited sitemap URL
  const [sitemapManuallyEdited, setSitemapManuallyEdited] = useState(false);

  // Track pre-scraping state
  const [isPreScraping, setIsPreScraping] = useState(false);

  // Load-once guard for the saved state (see loadSavedState), and the in-flight / once-per-mount
  // guards for ensureWorkspace.
  const didLoadStateRef = useRef(false);
  const ensureWorkspaceRef = useRef<Promise<{ id: string; slug: string } | null> | null>(null);
  const workspaceEnsuredRef = useRef(false);

  return {
    router, user, currentWorkspace, loadWorkspaces, workspaceSlug,
    currentStepKey, setCurrentStepKey, isLoading, setIsLoading, stateLoaded, setStateLoaded,
    data, setData, userType, setUserType, agencyName, setAgencyName, agencyWebsite, setAgencyWebsite,
    orgId, setOrgId,
    scrapeInFlightRef, customCompetitorName, setCustomCompetitorName, customCompetitorUrl, setCustomCompetitorUrl,
    generatedTopics, setGeneratedTopics, selectedTopics, setSelectedTopics, selectedPrompts, setSelectedPrompts,
    topicsError, setTopicsError, discovery, setDiscovery, discoveryError, setDiscoveryError, discoveryProgress, drafts,
    allCompetitors, setAllCompetitors, selectedCompetitors, setSelectedCompetitors,
    gscConnected, setGscConnected, gscConnecting, setGscConnecting, gscSites, setGscSites,
    gscSelectedSite, setGscSelectedSite, gscLoadingSites, setGscLoadingSites, gscSavingSite, setGscSavingSite,
    showManualUrl, setShowManualUrl, gscConnectionCheckedRef,
    sitemapManuallyEdited, setSitemapManuallyEdited, isPreScraping, setIsPreScraping,
    didLoadStateRef, ensureWorkspaceRef, workspaceEnsuredRef,
  };
}

export type WizardState = ReturnType<typeof useWizardState>;
