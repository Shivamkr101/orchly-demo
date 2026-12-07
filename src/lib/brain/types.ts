/**
 * Brand Brain: what every agent knows about the business (docs/features/brand-brain.md). The atom is
 * an ITEM, one sourced statement: a checkable fact or a guideline. Items sit in one of five fixed
 * SECTIONS (agents, the prompt budget and gap cards rely on them) and optionally a named GROUP;
 * personal items belong to one person and have no section. Client-safe.
 */
import { utcDay } from '@/lib/dates/utc'

export const BRAIN_SECTIONS = ['company', 'products', 'audience', 'strategy', 'voice'] as const;
export type BrainSection = (typeof BRAIN_SECTIONS)[number];

export const SECTION_LABEL: Record<BrainSection, string> = {
  company: 'Company',
  products: 'Products',
  audience: 'Audience',
  strategy: 'Strategy',
  voice: 'Voice',
};

/** What goes where. The drafting model and the agent's tools read this, so it is the one definition. */
export const SECTION_GUIDE: Record<BrainSection, string> = {
  company: 'who the business is and why customers pick it: identity, category, positioning, what sets it apart, competitors',
  products: 'plain facts about what it sells: capabilities, plans and pricing, limits, integrations (no comparative claims)',
  audience: 'who it is for and who it is not for, their problems, in their words',
  strategy: 'what matters right now: priorities, launches, what to push or hold back (time-bound)',
  voice: 'how it sounds: tone, words to use and avoid, spelling, formatting rules',
};

export type BrainKind = 'fact' | 'guideline';
export type BrainStatus = 'active' | 'review' | 'off';
type BrainScope = 'workspace' | 'personal';
export type BrainSource = 'website' | 'file' | 'conversation' | 'onboarding' | 'you' | 'profile';
export type StrategySteer = 'recommendations' | 'content';

export interface BrainSourceRef {
  url?: string;
  file_id?: string;
  file_name?: string;
  thread_id?: string;
  quote?: string;
}

export interface BrainItem {
  id: string;
  scope: BrainScope;
  section: BrainSection | null;
  group_id: string | null;
  kind: BrainKind;
  content: string;
  status: BrainStatus;
  fact_check: boolean;
  source: BrainSource;
  source_ref: BrainSourceRef;
  conflicts_with: string | null;
  sort: number;
  steers: StrategySteer[] | null;
  review_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BrainGroup {
  id: string;
  section: BrainSection;
  name: string;
  sort: number;
}

/** A strategy item past its review date is paused: agents stop using it until someone confirms it. */
export function isPaused(item: Pick<BrainItem, 'section' | 'review_at'>, today = utcDay()): boolean {
  return item.section === 'strategy' && !!item.review_at && item.review_at < today;
}
