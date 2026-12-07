/**
 * Prompt discovery: one engine that finds the prompts worth tracking, for the Prompts page, onboarding,
 * agents and the API. Every field of a request is optional except the workspace; what a caller leaves
 * out is filled with a default (see defaults.ts), so onboarding can send almost nothing and the
 * Prompts page can send everything its four steps collect.
 */

export const INTENTS = ['informational', 'commercial', 'transactional'] as const;
export type Intent = (typeof INTENTS)[number];
export type Branding = 'branded' | 'non_branded';

export type EvidenceSource = 'gsc' | 'bing' | 'fanout' | 'reddit' | 'paa' | 'web';
export type PromptSource = EvidenceSource | 'ai';

export interface Market {
  /** ISO 3166-1 alpha-2, upper case (US, GB, DE). */
  country: string;
  /** ISO 639-1 (en, de). */
  language: string;
}

export interface IntentMix {
  informational: number;
  commercial: number;
  transactional: number;
}

interface TopicInput {
  /** An existing topic's id; omit for a new topic. */
  id?: string;
  name: string;
}

export interface DiscoveryRequest {
  workspaceId: string;
  /** 'topics' returns suggested topics only; 'prompts' (default) returns topics and prompts. */
  stage?: 'topics' | 'prompts';
  /** Prompts wanted in total, across all markets. */
  count?: number;
  /** Share of branded prompts, 0 to 1. */
  brandedShare?: number;
  intentMix?: Partial<IntentMix>;
  /** Topics to write for. Omitted or empty: the engine suggests them. */
  topics?: TopicInput[];
  /** How many topics to suggest when none are given. */
  topicCount?: number;
  markets?: Market[];
  /** Buyer personas; omitted: the engine infers a few. Each becomes a tag on its prompts. */
  personas?: string[];
  /** Free text from the person asking, e.g. "focus on migration and pricing questions". */
  context?: string;
  /** Website text a caller already has (onboarding's scrape), used when no brand context exists yet. */
  siteContent?: string;
  /** Brand name and domain a caller already knows, used when the workspace has none stored yet. */
  brand?: { name?: string; domain?: string };
}

export interface Evidence {
  id: string;
  text: string;
  source: EvidenceSource;
  /** Impressions for search data, occurrences for fan-outs, score for Reddit. */
  weight: number;
  /** Alpha-2 market it came from, when known. */
  country?: string;
}

export interface DiscoveredTopic {
  id?: string;
  name: string;
  existing: boolean;
  /** Sum of the weight of real questions that belong to this topic (e.g. search impressions). */
  demand: number;
  /** How many real questions back it. */
  questions: number;
  why?: string;
}

export interface DiscoveredPrompt {
  key: string;
  text: string;
  topic: string;
  topicId?: string;
  country: string;
  language: string;
  branding: Branding;
  intent: Intent;
  persona: string | null;
  source: PromptSource;
  /** The real question it was written from, when there was one. */
  sourceText?: string;
  sourceWeight?: number;
}

export interface SourceReport {
  used: boolean;
  count: number;
  /** Why a source was skipped, e.g. "not connected". */
  note?: string;
}

export interface DiscoveryResult {
  topics: DiscoveredTopic[];
  prompts: DiscoveredPrompt[];
  personas: string[];
  markets: Market[];
  sources: Record<EvidenceSource, SourceReport>;
  settings: { count: number; brandedShare: number; intentMix: IntentMix };
  /** Platforms the workspace's plan includes: the default models for every prompt. */
  allowedModels: string[];
  /** Prompts the plan still has room for; null when unlimited or unknown. */
  remaining: number | null;
  /** Slots the engine could not fill with a prompt that honoured its labels (0 for a topics-only run). */
  shortBy?: number;
  timingsMs: Record<string, number>;
}

/** Progress a run reports while it works, streamed to the UI (see the discovery route's stream mode). */
export type DiscoveryStage = 'context' | 'sources' | 'topics' | 'research' | 'writing' | 'checking' | 'done';

export interface DiscoveryProgress {
  stage: DiscoveryStage;
  /** Plain-language line for the progress panel, e.g. "Found 1,718 searches in Search Console". */
  message: string;
  source?: EvidenceSource;
  count?: number;
}
