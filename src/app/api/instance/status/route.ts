import { route, RouteError } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { signupPolicy } from '@/lib/instance/signup';
import { installStatus } from '@/lib/instance/status';

export const dynamic = 'force-dynamic';

/** GET /api/instance/status -> InstallStatus   for the owner of a self-hosted install */
export const GET = route({ access: 'user' }, async ({ userId }) => {
  const { ownerUserId } = await signupPolicy(getSupabaseAdmin());
  if (!ownerUserId || ownerUserId !== userId) throw new RouteError(403, 'Only the owner of this install can see its status.');
  return installStatus();
});
