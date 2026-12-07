/**
 * The onboarding wizard's fixed data: the "how did you hear about us" channels, and the shape of the
 * form and of the saved state. The steps themselves are in community-steps.tsx and the registry.
 */
import { UsersIcon } from '@heroicons/react/24/solid';
import { ChatBubbleLeftIcon, EnvelopeIcon, MapIcon } from '@heroicons/react/24/outline';
import React from 'react';
import {
  OpenAILogo, AnthropicLogo, GeminiLogo, PerplexityLogo,
  GoogleLogo, RedditLogo, YouTubeLogo,
} from '@/components/ui/provider-logos';
import { platformLogo } from '@/lib/platforms';
import type { DiscoveryResult } from '@/lib/prompt-discovery/types';

/** Prompts a free plan may track. Onboarding may suggest more, but selects at most this many. */
export const FREE_PLAN_PROMPT_LIMIT = 15;

/** A competitor the wizard offers: suggested by the generator, typed by the person, or restored. */
export interface WizardCompetitor { name?: string; domain?: string; url?: string; website?: string }

/** Saved state from older wizards kept some competitors as bare domains. */
export function toWizardCompetitor(c: unknown): WizardCompetitor | null {
  if (typeof c === 'string') return c ? { name: c, domain: c } : null;
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return { name: str(o.name), domain: str(o.domain), url: str(o.url), website: str(o.website) };
}

/** A topic from the older topic generator, kept in saved state; only its prompt count is read. */
export interface SavedTopic { name?: string; prompts?: unknown[] }

/**
 * Every generated prompt starts selected. Users overwhelmingly want the whole
 * suggested set, and Continue is gated on at least one selection, so an empty
 * default just made everyone tick 15 boxes. Capped at FREE_PLAN_PROMPT_LIMIT so
 * the default can never hand out more tracking than the plan allows.
 */
export const selectAllPrompts = (topics: SavedTopic[]): Map<number, Set<number>> => {
  const selection = new Map<number, Set<number>>();
  let total = 0;
  topics.forEach((topic, topicIdx) => {
    const prompts = topic?.prompts || [];
    const picked = new Set<number>();
    prompts.forEach((_, promptIdx) => {
      if (total >= FREE_PLAN_PROMPT_LIMIT) return;
      picked.add(promptIdx);
      total += 1;
    });
    if (picked.size > 0) selection.set(topicIdx, picked);
  });
  return selection;
};

export interface OnboardingData {
  companyName: string;
  companyUrl: string;
  sitemapUrl: string;
  /** Acquisition channel picked on the discovery step. Maps 1:1 to organizations.discovery_source. */
  discoverySource: string;
  /** Which AI assistant, only when discoverySource === 'ai_chat'. */
  discoveryPlatform: string;
  /** Optional free-text answer to the channel-specific follow-up question. */
  discoveryDetail: string;
  primaryMarket: string;
  primaryLanguage: string;
}

/*
 * The discovery step, "How did you hear about Orchly AI?": a grid of logo blocks writing a fixed
 * slug to organizations.discovery_source, so the channels can be counted (free text spells the same
 * channel many ways), followed by ONE optional question tailored to the block picked.
 *
 * `value` must stay in sync with the `organizations_discovery_source_check` constraint.
 */
export type DiscoveryOption = {
  value: string;
  label: string;
  /** Rendered at 28px inside the block. Real brand logos where one exists, a Heroicon otherwise. */
  icon: React.ReactNode;
  /** The one-line label on the optional follow-up field. Human, not a form field name. */
  followUpLabel: string;
  followUpPlaceholder: string;
};

const LOGO_TILE = 'size-7';
const AI_CHAT_LOGO = 'size-6 rounded-full bg-background p-0.5 ring-1 ring-border';
const TILE_ICON = 'size-7 text-muted-foreground';

export const DISCOVERY_OPTIONS: DiscoveryOption[] = [
  {
    value: 'google_search',
    label: 'Google Search',
    icon: <GoogleLogo className={LOGO_TILE} />,
    followUpLabel: 'Organic search still works. What did you type into Google?',
    followUpPlaceholder: 'e.g. how to track my brand in ChatGPT answers',
  },
  {
    value: 'ai_chat',
    label: 'AI chat',
    // ChatGPT, Claude and Perplexity are enough to read as "AI search" at a glance. The full
    // list lives in the platform chips below, where it is an actual choice rather than a hint.
    icon: (
      <span className="flex items-center -space-x-1.5">
        <OpenAILogo className={AI_CHAT_LOGO} />
        <AnthropicLogo className={AI_CHAT_LOGO} />
        <PerplexityLogo className={AI_CHAT_LOGO} />
      </span>
    ),
    followUpLabel: 'An AI recommended us. Which one, and what did you ask it? 🤖',
    followUpPlaceholder: 'e.g. best tools to monitor brand mentions in AI search',
  },
  {
    value: 'linkedin',
    label: 'LinkedIn',
    icon: <img src="/provider-logos/linkedin.png" alt="" className={`${LOGO_TILE} object-contain`} />,
    followUpLabel: 'The feed did its job. Whose post was it?',
    followUpPlaceholder: 'e.g. a post about AI search from someone in my feed',
  },
  {
    value: 'reddit',
    label: 'Reddit',
    icon: <RedditLogo className={LOGO_TILE} />,
    followUpLabel: 'Bold of you to read the comments. Which subreddit or thread?',
    followUpPlaceholder: 'e.g. r/SEO, a thread about AI visibility tools',
  },
  {
    value: 'youtube',
    label: 'YouTube',
    icon: <YouTubeLogo className={LOGO_TILE} />,
    followUpLabel: 'Someone made a video about us. Whose was it?',
    followUpPlaceholder: 'e.g. a channel name, or the video title',
  },
  {
    value: 'email',
    label: 'Email',
    icon: <EnvelopeIcon className={TILE_ICON} />,
    followUpLabel: 'An email actually got opened. Which one was it?',
    followUpPlaceholder: 'e.g. a newsletter about GEO, or a cold email',
  },
  {
    value: 'referral',
    label: 'Someone recommended us',
    icon: <UsersIcon className={TILE_ICON} />,
    followUpLabel: 'Best kind of traffic. Who should we thank? 🙏',
    followUpPlaceholder: 'e.g. Priya from the growth team',
  },
  {
    value: 'other',
    label: 'Somewhere else',
    icon: <MapIcon className={TILE_ICON} />,
    followUpLabel: 'Now we are curious. Where did you find us?',
    followUpPlaceholder: 'e.g. a podcast, a Slack community, a conference booth',
  },
];

/* Sub-picker shown only for the AI chat block. Values match the discovery_platform CHECK. */
export const AI_PLATFORM_OPTIONS: { value: string; label: string; icon: React.ReactNode }[] = [
  { value: 'chatgpt', label: 'ChatGPT', icon: <OpenAILogo className="size-4" /> },
  { value: 'claude', label: 'Claude', icon: <AnthropicLogo className="size-4" /> },
  { value: 'perplexity', label: 'Perplexity', icon: <PerplexityLogo className="size-4" /> },
  { value: 'gemini', label: 'Gemini', icon: <GeminiLogo className="size-4" /> },
  // These two have no SVG component yet; the raster marks come from src/lib/platforms.ts.
  { value: 'copilot', label: 'Copilot', icon: <img src={platformLogo('copilot')} alt="" className="size-4 object-contain" /> },
  { value: 'grok', label: 'Grok', icon: <img src={platformLogo('grok')} alt="" className="size-4 object-contain" /> },
  { value: 'other', label: 'Another one', icon: <ChatBubbleLeftIcon className="size-4 text-foreground-secondary" /> },
];

export const discoveryOptionFor = (value: string): DiscoveryOption | undefined =>
  DISCOVERY_OPTIONS.find((o) => o.value === value);

// organizations.onboarding_state is a free-form jsonb bag owned by this wizard (form fields, generated
// topics, selections, the cached scrape). Every field may be missing on an older row.
export interface OnboardingState {
  onboarding_current_step_key?: string | null;
  companyName?: string;
  companyUrl?: string;
  sitemapUrl?: string;
  discoverySource?: string;
  discoveryPlatform?: string;
  discoveryDetail?: string;
  primaryMarket?: string;
  primaryLanguage?: string;
  userType?: 'brand' | 'agency';
  agencyName?: string;
  agencyWebsite?: string;
  generatedTopics?: SavedTopic[];
  discovery?: DiscoveryResult | null;
  selectedTopics?: number[];
  /** Topic index (as a string key) to the indices of its selected prompts. */
  selectedPrompts?: Record<string, number[]>;
  /** Raw competitor entries; read them through toWizardCompetitor. */
  allCompetitors?: unknown[];
  selectedCompetitors?: number[];
  scrapedContent?: string;
  scrapedAt?: string | null;
}
