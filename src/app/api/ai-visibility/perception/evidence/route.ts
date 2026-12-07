import { z } from 'zod';
import { route } from '@/lib/route';
import { envelope, rangeFrom } from '@/lib/perception/api';
import { evidence } from '@/lib/perception/queries';

/** The quotes, prompts and sources behind one attribute, objection or claim. */
export const GET = route({
  query: z.object({
    kind: z.enum(['attribute', 'objection', 'claim'], { message: 'kind must be attribute, objection or claim' }),
    group_id: z.string().optional(),
    claim_key: z.string().optional(),
    brand_id: z.string().optional(),
  }).refine((q) => q.group_id || q.claim_key, 'group_id or claim_key is required'),
  cache: true,
}, async ({ query, req, db, workspaceId }) => envelope(await evidence(db, workspaceId, {
  kind: query.kind, groupId: query.group_id, claimKey: query.claim_key, brandId: query.brand_id, ...rangeFrom(req.nextUrl.searchParams),
})));
