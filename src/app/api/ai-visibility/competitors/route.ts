import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { trackCompetitor, TrackingError } from '@/lib/tracking';

/** GET /api/ai-visibility/competitors?workspace_id=: the workspace's competitors, newest first. */
export const GET = route({}, async ({ db, workspaceId }) => {
  const { data: competitors, error } = await db
    .from('ai_competitors')
    .select('*')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return { competitors: competitors || [] };
});

/** POST /api/ai-visibility/competitors: track a competitor. */
export const POST = route({
  status: 201,
  body: z.object({
    domain: z.string().nullish(),
    name: z.string().nullish(),
    aliases: z.array(z.string()).nullish(),
    alias_domains: z.array(z.string()).nullish(),
  }),
}, async ({ body, db, workspaceId }) => {
  if (!body.domain) throw new RouteError(400, 'workspace_id and domain are required');
  // Domain normalisation, the duplicate rule and the write live in lib/tracking, shared with the
  // public API and the agent tools. ai_competitors is the write target; the trigger mirrors it.
  try {
    const { competitor } = await trackCompetitor(db, {
      workspaceId, name: body.name, domain: body.domain,
      aliases: body.aliases || [], aliasDomains: body.alias_domains || [], onExisting: 'conflict',
    });
    return { competitor };
  } catch (e) {
    if (e instanceof TrackingError) throw new RouteError(400, e.message);
    throw e;
  }
});
