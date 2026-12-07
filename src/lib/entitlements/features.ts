/**
 * Which feature is available to whom. Plan tiers are product decisions that ship with code, so they
 * live here, not in a table: a feature unlocks when the plan tier (from `subscription_plan_base.name`,
 * case-insensitive) is >= its `minTier`; `agency` outranks Business. Pure, for client and server. In
 * the community edition every feature is available and ORCHLY_API_HOURLY_LIMIT sets the API limit.
 */
import { isCloud } from '@/lib/edition';

// Ascending plan ranks. "No Plan" / unknown / trial all sit at the bottom.
const TIER_RANK: Record<string, number> = {
  'no plan': 0,
  'free trial': 0,
  trial: 0,
  essential: 1,
  pro: 2,
  business: 3,
  agency: 4,
};

export type PlanTierKey = 'essential' | 'pro' | 'business' | 'agency';

export type FeatureKey = 'shopping' | 'ai_traffic';

export interface FeatureEntitlement {
  key: FeatureKey;
  /** Display name used in the upgrade UI. */
  label: string;
  /** Minimum plan tier that unlocks the feature. */
  minTier: PlanTierKey;
  /** One-line value prop for the upgrade screen. */
  tagline: string;
  /** Bullet points shown on the upgrade screen ("what you unlock"). */
  highlights: string[];
  /**
   * Help articles offered on the lock screen, as keys of HELP_ARTICLES
   * (src/components/ui/empty-state/help.ts). Typed loosely here so this stays a pure, UI-free module.
   */
  docs: string[];
}

export const FEATURE_ENTITLEMENTS: Record<FeatureKey, FeatureEntitlement> = {
  shopping: {
    key: 'shopping',
    label: 'Shopping Visibility',
    minTier: 'pro',
    tagline: 'See how often AI assistants recommend each of your products, at what price, and which competitors win instead.',
    highlights: [
      'Every product AI answers name, in the text and in shopping cards, matched to your catalog',
      'Visibility, win rate and rank per product against the competing products in the same answers',
      'The prices AI quotes against your catalog, and the merchants and sources behind them',
    ],
    docs: ['shopping', 'aiPrompts'],
  },
  ai_traffic: {
    key: 'ai_traffic',
    label: 'AI Traffic',
    minTier: 'pro',
    tagline: 'See the real visitors and bots that AI assistants like ChatGPT and Perplexity send to your site.',
    highlights: [
      'Measure referral traffic from ChatGPT, Perplexity, Gemini and more',
      'Separate real human visits from AI crawler bots',
      'See which pages and countries AI assistants send you',
    ],
    docs: ['aiTraffic', 'connectCms'],
  },
};

/** Normalize a DB plan name to its tier rank (0 = trial / no plan). */
export function planRank(planName: string | null | undefined): number {
  if (!planName) return 0;
  return TIER_RANK[planName.trim().toLowerCase()] ?? 0;
}

/**
 * Public-API hourly request ceiling by plan, enforced at the ORGANIZATION level (the plan lives on the
 * org). Shared across all the org's keys and workspaces. See docs/features/public-api-and-mcp.md.
 * `null`/unknown plans (trial/no-plan) get a small allowance so trials can evaluate the API.
 */
const API_HOURLY_LIMIT_BY_RANK: Record<number, number> = {
  0: 60,    // trial / no plan — enough to evaluate
  1: 250,   // essential
  2: 1000,  // pro
  3: 5000,  // business
  4: 20000, // agency
};

/** Hourly API request ceiling for a plan (per organization). Overridable per-customer above this. */
export function apiHourlyLimit(planName: string | null | undefined): number {
  if (!isCloud) return Number(process.env.ORCHLY_API_HOURLY_LIMIT) || COMMUNITY_API_HOURLY_LIMIT;
  return API_HOURLY_LIMIT_BY_RANK[planRank(planName)] ?? API_HOURLY_LIMIT_BY_RANK[0];
}

/** Community default: high enough never to bite a single team, low enough to stop a runaway script. */
const COMMUNITY_API_HOURLY_LIMIT = 10_000;

/** True if the given plan can access the feature. */
export function canAccessFeature(planName: string | null | undefined, feature: FeatureKey): boolean {
  if (!isCloud) return true;
  const ent = FEATURE_ENTITLEMENTS[feature];
  if (!ent) return true;
  return planRank(planName) >= TIER_RANK[ent.minTier];
}

/** Display names of the plans that unlock a feature (for the upgrade screen). */
export function plansThatUnlock(feature: FeatureKey): string[] {
  const ent = FEATURE_ENTITLEMENTS[feature];
  const min = TIER_RANK[ent.minTier];
  const LABELS: Record<string, string> = { pro: 'Pro', business: 'Business', agency: 'Agency' };
  return Object.entries(TIER_RANK)
    .filter(([key, rank]) => rank >= min && LABELS[key])
    .sort((a, b) => a[1] - b[1])
    .map(([key]) => LABELS[key]);
}
