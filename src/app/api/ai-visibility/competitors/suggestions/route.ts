// API: brands AI engines mention that are not tracked yet (the Competitors page's suggestions).
import { route } from '@/lib/route';
import { discoverCompetitors } from '@/lib/tracking';

/**
 * GET /api/ai-visibility/competitors/suggestions?workspace_id=xxx
 * Ranked by mentions in the last 30 days. The same function the agent's list_records (kind competitor_suggestions) calls.
 */
export const GET = route({}, async ({ db, workspaceId }) => {
  const found = await discoverCompetitors(db, { workspaceId, days: 30, limit: 100 });
  return {
    suggestions: found.map((b, index) => ({ id: `suggestion-${index}`, name: b.name, domain: b.domain, mention_count: b.mention_count, is_suggestion: true })),
  };
});
