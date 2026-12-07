import { z } from 'zod';
import { route, RouteError } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DELETE /api/api-keys/[id]: revoke an API key. Org admins only, enforced by row-level security on
 * api_keys, so this runs on the caller's own client. Soft-revoked (revoked_at) so audit and usage
 * history keep referencing it.
 */
export const DELETE = route({
  access: 'user', strict: true, params: z.object({ id: z.string() }),
}, async ({ params, db }) => {
  const { data, error } = await db
    .from('api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', params.id)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();
  if (error && /row-level security|permission/i.test(error.message)) throw new RouteError(403, 'Only organization admins can revoke API keys.');
  if (error) throw error;
  if (!data) throw new RouteError(404, 'Key not found or already revoked.');
  return { revoked: true };
});
