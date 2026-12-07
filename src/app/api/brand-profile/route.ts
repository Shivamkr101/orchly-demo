import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { updateBrandProfile, BrandProfileError } from '@/lib/brand/profile';

/** GET /api/brand-profile?workspace_id=xxx  The workspace's brand profile, or null. */
export const GET = route({}, async ({ db, workspaceId }) => {
  const { data, error } = await db.from('brand_profiles').select('*').eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw error;
  return data;
});

/**
 * PUT /api/brand-profile { workspace_id, ...fields }
 * Update the brand profile. Only the editable fields pass (lib/brand/profile.ts).
 */
export const PUT = route({ body: z.record(z.unknown()) }, async ({ body, db, workspaceId }) => {
  const { workspace_id: _, ...patch } = body;
  try {
    return await updateBrandProfile(db, { workspaceId, patch });
  } catch (e) {
    if (e instanceof BrandProfileError) throw new RouteError(400, e.message);
    throw e;
  }
});
