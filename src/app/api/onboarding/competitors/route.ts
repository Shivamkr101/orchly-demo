import { z } from 'zod';
import { route } from '@/lib/route';
import '@edition/server';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';
import { runCompetitorsSavedHooks } from '@/lib/onboarding/hooks';
import { log } from '@/lib/log';

export const runtime = 'nodejs';

/**
 * POST /api/onboarding/competitors
 *
 * The onboarding competitors step's save: replace the workspace's competitor set in one same-origin
 * round-trip (browser-to-Supabase writes can fail on Safari's "-1005 network connection was lost"),
 * then run the work paid features start from it (src/lib/onboarding/hooks.ts).
 *
 * Body: { workspace_id, competitors: [{ name, domain, website? }] }
 */
const Competitor = z.object({ name: z.string().nullish(), domain: z.string().nullish(), website: z.string().nullish() });

export const POST = route({
  body: z.object({ competitors: z.array(Competitor.catch({})).catch([]).default([]) }),
}, async ({ body, db, workspaceId }) => {
  const competitors = body.competitors
    .map((c) => {
      const domain = (c.domain || '').trim();
      return { name: (c.name || domain).trim(), domain, website: (c.website || (domain ? `https://${domain}` : '')).trim() };
    })
    .filter((c) => c.name || c.domain);

  // Replace the existing competitor set for this workspace.
  const { error: deleteError } = await db.from('ai_competitors').delete().eq('workspace_id', workspaceId);
  // The competitor mirror trigger changes the tracked brands in the cached workspace context.
  await invalidateWorkspaceContext(workspaceId);
  if (deleteError) throw deleteError;

  if (competitors.length) {
    const { error } = await db.from('ai_competitors').insert(competitors.map((c) => ({ workspace_id: workspaceId, ...c, is_active: true })));
    if (error) throw error;

    /*
     * Also into workspace_brands, the identity table everything downstream reads; otherwise a new
     * workspace has no competitors there until the mention detector finds them (the competitor
     * link gap needs two competitor domains on day one). Best-effort per competitor: the RPC is
     * an upsert, and one bad domain must not fail the step.
     */
    for (const c of competitors) {
      if (!c.domain && !c.website) continue;
      const { error: seedError } = await db.rpc('upsert_workspace_brand', {
        p_workspace_id: workspaceId, p_kind: 'competitor', p_name: c.name, p_domain: c.website || c.domain, p_aliases: [], p_alias_domains: [],
      });
      if (seedError) void log.error('onboarding competitor brand seed failed', seedError, { workspace_id: workspaceId, domain: c.domain });
    }
    await invalidateWorkspaceContext(workspaceId);
  }

  await runCompetitorsSavedHooks({ workspaceId, competitors });
  return { competitorsInserted: competitors.length };
});
