import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { authenticatedUserId } from '@/lib/workspace-context';
import { setOpenSignup, signupPolicy } from '@/lib/instance/signup';

/**
 * GET   /api/instance/signup             -> { open, isOwner }   whether this install takes new accounts
 * PATCH /api/instance/signup { open }    the install's owner opens or closes signups
 */
export const GET = route({ access: 'public' }, async () => {
  const [policy, userId] = await Promise.all([signupPolicy(getSupabaseAdmin()), authenticatedUserId()]);
  return { open: policy.open, isOwner: !!userId && userId === policy.ownerUserId };
});

export const PATCH = route({
  access: 'user', strict: true, body: z.object({ open: z.boolean() }),
}, async ({ body, userId }) => {
  const db = getSupabaseAdmin();
  const policy = await signupPolicy(db);
  if (!policy.ownerUserId || policy.ownerUserId !== userId) throw new RouteError(403, 'Only the owner of this install can change who may sign up.');
  await setOpenSignup(db, body.open);
  return { open: body.open };
});
