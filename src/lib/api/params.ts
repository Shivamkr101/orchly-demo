// Shared parameter handling for the analytics endpoints that are not served by an agent tool
// (shopping, responses, rankings). The period comes from the agent's resolver, so every door (app
// agent, MCP, REST) agrees on what "the last 30 days" and "the previous period" mean.
import { resolvePeriod, type Period } from '@/lib/insight/period';
import { promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { ALL_PLATFORMS } from '@/lib/entitlements/platforms';

export { promptScopeFromRequest as resolvePromptIds } from '@/lib/ai-visibility/prompt-tags';

export function periodFrom(sp: URLSearchParams): Period {
  return resolvePeriod({ date_from: sp.get('date_from') ?? undefined, date_to: sp.get('date_to') ?? undefined });
}

export const periodView = (p: Period) => ({ date_from: p.from, date_to: p.to, compared_with: { date_from: p.prevFrom, date_to: p.prevTo }, days: p.days });

/*
 * Platform ids in the underscore form the API's first documentation used, mapped to the catalog's.
 * Without this, a filter on `google_ai_overview` silently returns nothing.
 */
const PLATFORM_ALIASES: Record<string, string> = { google_ai_overview: 'google-ai-overview', google_ai_mode: 'google-ai-mode', aio: 'google-ai-overview' };

export function normalisePlatforms(raw: string | null): string[] {
  if (!raw || raw === 'all') return [];
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).map((p) => PLATFORM_ALIASES[p] ?? p)
    .filter((p) => (ALL_PLATFORMS as readonly string[]).includes(p));
}

/** Filters most AI-visibility pipes take: platform, topic, country and the prompt-tag scope. */
export function commonFilters(sp: URLSearchParams, promptIds?: string[]) {
  const platforms = normalisePlatforms(sp.get('platform'));
  const topicId = sp.get('topic_id');
  const country = sp.get('country');
  return {
    ...(platforms.length ? { platform: platforms } : {}),
    ...(topicId && topicId !== 'all' ? { topic_id: topicId.split(',') } : {}),
    ...(country && country !== 'all' ? { country: country.split(',') } : {}),
    ...promptIdsParam(promptIds),
  };
}
