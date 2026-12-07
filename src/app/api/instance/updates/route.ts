import { route, RouteError } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { signupPolicy } from '@/lib/instance/signup';
import { subscribeToUpdates, unsubscribeFromUpdates, updateContactSchema } from '@/lib/telemetry/update-contacts';

export const dynamic = 'force-dynamic';

async function assertOwner(userId: string) {
  const { ownerUserId } = await signupPolicy(getSupabaseAdmin());
  if (!ownerUserId || ownerUserId !== userId) throw new RouteError(403, 'Only the owner of this install can change its update emails.');
}

/**
 * PUT    /api/instance/updates { email, company? }  -> { email, company }   subscribe to update emails
 * DELETE /api/instance/updates                      -> { ok }               unsubscribe
 * For the owner of a self-hosted install; the contact goes to Orchly Cloud (update-contacts.ts).
 */
export const PUT = route({ access: 'user', strict: true, body: updateContactSchema }, async ({ body, userId }) => {
  await assertOwner(userId);
  await subscribeToUpdates(getSupabaseAdmin(), body);
  return body;
});

export const DELETE = route({ access: 'user' }, async ({ userId }) => {
  await assertOwner(userId);
  await unsubscribeFromUpdates(getSupabaseAdmin());
  return { ok: true };
});
