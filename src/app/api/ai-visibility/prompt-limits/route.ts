import { route } from '@/lib/route';
import { createAuthenticatedClient } from '@/lib/supabase/api-auth';
import { BASE_PLATFORMS } from '@/lib/entitlements/platforms';
import { entitledPlatforms } from '@/lib/entitlements/server';

/** GET /api/ai-visibility/prompt-limits?workspace_id=: prompt count against the plan's prompt limit. */
export const GET = route({}, async ({ db, workspaceId, time }) => {
  /*
   * The limit RPC runs under the caller's row-level security, so it stays on the user's client; the
   * models lookup trusts its workspace id, so it is server-only and runs as admin.
   */
  const { client } = await createAuthenticatedClient();
  if (!client) throw new Error('No session client after membership was proven');
  const [limitRes, models] = await time('rpc', Promise.all([
    client.rpc('can_create_ai_visibility_prompt', { p_workspace_id: workspaceId }),
    entitledPlatforms(db, workspaceId),
  ]));
  if (limitRes.error) throw limitRes.error;
  const limits = limitRes.data?.[0];
  if (!limits) throw new Error('can_create_ai_visibility_prompt returned no row');

  return {
    can_create: limits.can_create,
    current_count: limits.current_count,
    prompt_limit: limits.prompt_limit,
    plan_name: limits.plan_name,
    remaining_prompts: limits.remaining_prompts,
    allowed_models: models.length ? models : [...BASE_PLATFORMS],
  };
});
