/**
 * GET  /api/brain/website?workspace_id=              the key pages Brand Brain reads, with what each gave
 * POST /api/brain/website { workspace_id, url, pinned } add or drop a key page
 * POST /api/brain/website { workspace_id, reread: true } re-read the key pages now (in the background)
 */
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { listWebsitePages, pinPage } from '@/lib/brain/website';
import { limitSpend } from '@/lib/rate-limit/spend';
import { inngest } from '@/inngest/client';

export const GET = route({}, async ({ db, workspaceId }) => {
  const [pages, { count }] = await Promise.all([
    listWebsitePages(db, workspaceId),
    db.from('page_content').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId),
  ]);
  return { pages, known_pages: count ?? 0 };
});

export const POST = route({
  body: z.object({ reread: z.boolean().optional(), url: z.string().optional(), pinned: z.boolean().optional() }),
}, async ({ body, db, workspaceId, userId }) => {
  if (body.reread) {
    const limited = await limitSpend('site_reread', { userId, workspaceId });
    if (limited) return limited;
    await inngest.send({ name: 'brain/website.read', data: { workspaceId, force: true } });
    return { queued: true };
  }
  if (!body.url) throw new RouteError(400, 'url is required');
  await pinPage(db, { workspaceId, url: body.url, pinned: body.pinned !== false });
  return { ok: true };
});
