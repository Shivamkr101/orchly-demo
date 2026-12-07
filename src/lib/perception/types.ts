/**
 * Perception: what AI engines say about a brand when asked about it directly. Deliberately apart from
 * tracked prompts: a small weekly brand-focused set mined for attributes, objections and checkable
 * claims, never counted toward the prompt limit or fed into visibility. Postgres holds prompts,
 * settings, dictionary and ledger; everything mined is a Tinybird event (perception_* datasources).
 */

export const PERCEPTION_PROMPT_TYPES = ['evaluate', 'objection', 'head_to_head', 'best_for', 'fact'] as const;
export type PerceptionPromptType = (typeof PERCEPTION_PROMPT_TYPES)[number];

type StatementKind = 'attribute' | 'objection' | 'claim';
export type GroupKind = 'attribute' | 'objection';
export type Tone = -1 | 0 | 1;
export type Verdict = 'supported' | 'contradicted' | 'unrelated' | 'dismissed';

export interface PerceptionPrompt {
  id: string;
  workspace_id: string;
  type: PerceptionPromptType;
  text: string;
  subject_brand_id: string | null;
  rival_brand_id: string | null;
  group_id: string | null;
  fact_id: string | null;
  origin: 'auto' | 'user';
  enabled: boolean;
  last_run_at: string | null;
  created_at: string;
}

export interface PerceptionSettings {
  workspace_id: string;
  enabled: boolean;
  platforms: string[];
  competitor_ids: string[];
  country: string;
  category: string | null;
  scan_day: number;
  generated_at: string | null;
  last_run_at: string | null;
  last_run_week: string | null;
}

/** A tracked brand as the pipeline sees it. */
export interface PerceptionBrand {
  id: string;
  name: string;
  domain: string | null;
  isOwn: boolean;
  aliases: string[];
}

/** A Brand Brain fact that may be used to check claims. */
export interface CheckableFact {
  id: string;
  section: string;
  content: string;
}

/** One statement mined from an answer, after grounding. */
export interface MinedStatement {
  brandId: string;
  kind: StatementKind;
  /** attribute / objection: short normalised label ("easy setup"). claim: '' */
  term: string;
  /** claim: one self-contained assertion. attribute / objection: '' */
  claim: string;
  quote: string;
  tone: Tone;
  /** 1-based order within (brand, kind) in this answer. */
  ordinal: number;
  /** claim only: the fact it was judged against, and the verdict. */
  factId?: string | null;
  verdict?: Verdict;
}
