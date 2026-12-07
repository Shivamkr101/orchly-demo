// API: update or remove one competitor. The rules are lib/tracking's, shared with the public API and the agent.
import { z } from 'zod';
import { route } from '@/lib/route';
import { updateCompetitor, removeCompetitors } from '@/lib/tracking';

const row = { table: 'ai_competitors' } as const;
const params = z.object({ id: z.string() });

/** PUT /api/ai-visibility/competitors/[id]: name, domain (normalised, unique) and aliases. */
export const PUT = route({
  row, params,
  body: z.object({
    name: z.string().optional(),
    domain: z.string().optional(),
    aliases: z.array(z.string()).optional(),
    alias_domains: z.array(z.string()).optional(),
  }),
}, async ({ params: { id }, body, db, workspaceId }) => ({
  competitor: await updateCompetitor(db, {
    workspaceId, ref: id, name: body.name, domain: body.domain, aliases: body.aliases, aliasDomains: body.alias_domains,
  }),
}));

/**
 * DELETE /api/ai-visibility/competitors/[id]: stop tracking a competitor. Its brand is demoted to
 * "discovered" by the mirror trigger, so its history stays and it leaves the competitor views.
 */
export const DELETE = route({ row, params }, async ({ params: { id }, db, workspaceId }) => {
  await removeCompetitors(db, { workspaceId, refs: [id] });
});
