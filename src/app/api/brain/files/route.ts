/**
 * POST /api/brain/files
 *   { workspace_id, name, text, type?, size? }  a file whose text the page already extracted
 *   { workspace_id, url }                       a link, read on the server
 * Either way it is searchable when this returns, and its facts are drafted for review.
 */
import { z } from 'zod';
import { route } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { runOp } from '@/lib/ops/define';
import { addBrainFileOp } from '@/lib/ops/brain';
import { addFile } from '@/lib/brain/files';

export const maxDuration = 120;

export const POST = route({
  body: z.object({
    url: z.string().optional(),
    name: z.string().nullish().transform((v) => v ?? 'Untitled'),
    text: z.string().nullish().transform((v) => v ?? ''),
    type: z.string().nullish().transform((v) => v ?? 'text'),
    size: z.number().nullish(),
  }),
}, async ({ body, db, workspaceId, userId }) => {
  // A URL is scraped first; every file is embedded.
  const limited = await limitSpend(body.url ? 'scrape' : 'embed', { userId, workspaceId });
  if (limited) return limited;
  if (body.url) return runOp(addBrainFileOp, { url: body.url }, { db, workspaceId, userId, surface: 'app' });
  const { file, chunks } = await addFile(db, { workspaceId, userId, name: body.name, text: body.text, type: body.type, size: body.size ?? null });
  return { file, passages: chunks };
});
