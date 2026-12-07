import { route } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { signupPolicy } from '@/lib/instance/signup';
import { featureStatus } from '@/lib/instance/status';

export const dynamic = 'force-dynamic';

/**
 * GET /api/instance/setup -> { missing: { id, label }[] }
 * The main features this install has not set up, for its owner; empty for everyone else and on Orchly Cloud.
 */
export const GET = route({ access: 'user' }, async ({ userId }) => {
  const { ownerUserId } = await signupPolicy(getSupabaseAdmin());
  if (!ownerUserId || ownerUserId !== userId) return { missing: [] };
  return { missing: featureStatus().filter((f) => f.core && !f.ready).map(({ id, label }) => ({ id, label })) };
});
