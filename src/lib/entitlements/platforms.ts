/**
 * Which AI platforms a workspace may run prompts against: three in every plan, the rest paid add-ons.
 * One definition, imported by every default, fallback and picker, because hand-written copies of the
 * list drift and then run prompts on platforms the workspace has not bought.
 */
import { isCloud } from '@/lib/edition';
import { platformName } from '@/lib/platforms';

/** The six platforms the product can execute against. Distinct from model ids. */
export const ALL_PLATFORMS = [
  'chatgpt',
  'google-ai-overview',
  'perplexity',
  'gemini',
  'google-ai-mode',
  'claude',
] as const;

export type Platform = (typeof ALL_PLATFORMS)[number];

/** How each platform is named to a person: on an approval card, in an agent's question. */
export const PLATFORM_LABEL = Object.fromEntries(ALL_PLATFORMS.map((p) => [p, platformName(p)])) as Record<Platform, string>;

/**
 * Included in every plan, and the only thing a workspace gets before it has bought anything.
 *
 * Onboarding runs before any subscription exists, so this is what a brand-new workspace is
 * provisioned with. It matches the pricing page exactly: ChatGPT, Google AI Overview and Perplexity
 * are "included in the base plan", everything else is "available as on-demand paid add-ons".
 */
export const BASE_PLATFORMS: readonly Platform[] = ['chatgpt', 'google-ai-overview', 'perplexity'];

/** Sold separately. Never granted by default, whatever the plan tier. */
export const ADDON_PLATFORMS: readonly Platform[] = ['gemini', 'google-ai-mode', 'claude'];

/**
 * Narrow a requested set to what the workspace is actually entitled to.
 *
 * Every write path runs through this, because the UI filtering its picker is a courtesy and not a
 * control: a request body can name any platform. Empty input means "give me the default", never
 * "give me everything".
 *
 * In the community edition there are no add-ons: the operator pays Bright Data directly, so every
 * platform the install can reach may be requested (entitledPlatforms), and the default stays the
 * base three.
 */
export function allowedPlatforms(
  requested: readonly string[] | null | undefined,
  entitled: readonly string[] | null | undefined,
): Platform[] {
  const isPlatform = (p: string): p is Platform => (ALL_PLATFORMS as readonly string[]).includes(p);
  const granted = (entitled ?? []).filter(isPlatform);
  const valid: readonly Platform[] = granted.length ? granted : isCloud ? BASE_PLATFORMS : ALL_PLATFORMS;
  const fallback = isCloud ? valid : BASE_PLATFORMS.filter((p) => valid.includes(p));
  if (!requested?.length) return [...fallback];
  const kept = requested.filter((p): p is Platform => valid.includes(p as Platform));
  // A request for nothing but unentitled platforms falls back to the grant rather than provisioning
  // a prompt with no platforms at all, which would silently never run.
  return kept.length ? kept : [...fallback];
}
