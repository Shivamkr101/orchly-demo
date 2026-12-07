/**
 * The order of the onboarding steps and the moves through it, by step key. Pure, so it can be tested
 * without React: the step definitions themselves live in community-steps.tsx and the registry.
 */

/** The community edition's steps, in order. Orchly Cloud inserts its own around them. */
export const COMMUNITY_STEP_KEYS = ['brand_website', 'market_language', 'topics', 'competitors'] as const;
export type CommunityStepKey = (typeof COMMUNITY_STEP_KEYS)[number];

/**
 * The order the wizard had when progress was saved as a 1-based number
 * (organizations.onboarding_current_step). Rows saved then still carry only that number, and the
 * column keeps the same meaning for anything that reads it, so it must never change.
 */
export const LEGACY_STEP_ORDER = ['brand_website', 'market_language', 'discovery', 'topics', 'competitors', 'subscribe'] as const;

/** A step added to the base list: inserted right after `after`, or at the end when that is absent. */
export interface StepInsertion<T> {
  step: T;
  after?: string;
}

/** The base steps with the insertions applied in the order they were registered. */
export function orderSteps<T extends { key: string }>(base: readonly T[], insertions: readonly StepInsertion<T>[]): T[] {
  const steps = [...base];
  for (const { step, after } of insertions) {
    if (steps.some((s) => s.key === step.key)) continue;
    const anchor = after ? steps.findIndex((s) => s.key === after) : -1;
    if (anchor >= 0) steps.splice(anchor + 1, 0, step);
    else steps.push(step);
  }
  return steps;
}

export function nextStepKey(order: readonly string[], key: string): string | null {
  const i = order.indexOf(key);
  return i >= 0 && i + 1 < order.length ? order[i + 1] : null;
}

export function previousStepKey(order: readonly string[], key: string): string | null {
  const i = order.indexOf(key);
  return i > 0 ? order[i - 1] : null;
}

/** The 1-based position of `key` in the legacy order, written to the numeric column; 0 when unknown. */
export function legacyStepNumber(key: string): number {
  return (LEGACY_STEP_ORDER as readonly string[]).indexOf(key) + 1;
}

/**
 * Where a returning user lands. Saved progress names the last COMPLETED step: by key, or on older rows
 * only by its legacy number. The user continues at the next registered step. A completed step this
 * edition does not have (Cloud's `discovery` on a community install) is skipped over in legacy order;
 * when nothing registered follows, the last step is shown again.
 */
export function resumeStepKey(
  order: readonly string[],
  savedKey: string | null | undefined,
  legacyStep: number | null | undefined,
): string {
  const legacy = LEGACY_STEP_ORDER as readonly string[];
  const completed = savedKey || (legacyStep != null && legacyStep >= 1 ? legacy[legacyStep - 1] : undefined);
  if (!completed || order.length === 0) return order[0];

  const last = order[order.length - 1];
  if (order.includes(completed)) return nextStepKey(order, completed) ?? last;

  const at = legacy.indexOf(completed);
  if (at < 0) return order[0];
  return legacy.slice(at + 1).find((k) => order.includes(k)) ?? last;
}

/** The dev preview's `?step=`: a step key, or a 1-based position in the current order. */
export function previewStepKey(order: readonly string[], raw: string): string {
  if (order.includes(raw)) return raw;
  const n = Number(raw) || 1;
  return order[Math.min(Math.max(n, 1), order.length) - 1];
}
