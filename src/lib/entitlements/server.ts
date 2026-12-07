// Server-side entitlement checks. The UI gate is bypassable, so paid features must also be enforced
// at the API layer. Resolves the workspace's org plan via the same RPC the client hook uses (so client
// and server agree on plan_name), then checks it against the entitlements config.

import { isCloud } from '@/lib/edition';
import { servesVendor } from '@/lib/ai/models';
import { canAccessFeature, type FeatureKey } from './features';
import { ALL_PLATFORMS } from './platforms';
import type { Db } from '@/lib/supabase/db';
import { cachedWorkspacePlan, notePlanName } from '@/lib/workspace-context';

/** Resolve the plan name for the workspace's organization, or null if none. */
export async function getWorkspacePlanName(supabase: Db, workspaceId: string): Promise<string | null> {
  const { data: ws } = await supabase
    .from('workspaces').select('organization_id').eq('id', workspaceId).single();
  const orgId = ws?.organization_id;
  if (!orgId) return null;

  const { data, error } = await supabase.rpc('get_organization_subscription_data', {
    p_organization_id: orgId,
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  return row?.plan_name ?? null;
}

/**
 * Resolve the plan name for an organization directly (used by the public API, which is org-scoped).
 * Throws when the lookup fails: a failed lookup is not "no plan", and reading it as one answered
 * paying customers with upgrade_required and the no-plan rate limit during an outage.
 */
export async function getOrganizationPlanName(supabase: Db, orgId: string): Promise<string | null> {
  if (!orgId) return null;
  const { data, error } = await supabase.rpc('get_organization_subscription_data', {
    p_organization_id: orgId,
  });
  if (error) throw new Error(`plan lookup failed: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  return row?.plan_name ?? null;
}

/*
 * The plan normally comes from the workspace context (src/lib/workspace-context.ts): pass the
 * context in, or let cachedWorkspacePlan find it (in-process memo of contexts resolved on this
 * instance, then the cached context body in Redis). Only when neither knows the workspace does this
 * pay the two serial round trips of getWorkspacePlanName.
 *
 * A null plan from that fallback is not remembered: it is indistinguishable from a transient RPC
 * failure, so an upgrade takes effect on the next request rather than after a wait. `allowed` is
 * recomputed from the plan (canAccessFeature is pure), so one cached plan serves every feature.
 */

/** Whether the workspace's plan unlocks the feature (plus the resolved plan name for messaging). */
export async function workspaceCanAccess(
  supabase: Db,
  workspaceId: string,
  feature: FeatureKey,
  ctx?: { workspaceId: string; planName: string | null },
): Promise<{ allowed: boolean; planName: string | null }> {
  if (!isCloud) return { allowed: true, planName: null };
  let planName: string | null | undefined =
    ctx && ctx.workspaceId === workspaceId ? ctx.planName : await cachedWorkspacePlan(workspaceId);
  if (planName === undefined) {
    planName = await getWorkspacePlanName(supabase, workspaceId);
    if (planName) notePlanName(workspaceId, planName);
  }
  return { allowed: canAccessFeature(planName, feature), planName };
}

/**
 * The AI platforms a workspace may run prompts on. Orchly Cloud reads the plan and its add-on grants
 * (get_allowed_ai_models_for_workspace). A self-hosted install has no plans: it runs every platform
 * it can reach, which leaves out Claude unless the AI provider serves Anthropic models.
 *
 * An empty list means the lookup failed; callers treat it as "no narrowing" rather than "nothing".
 */
export async function entitledPlatforms(db: Db, workspaceId: string): Promise<string[]> {
  if (!isCloud) return ALL_PLATFORMS.filter((p) => p !== 'claude' || canRunPlatform(p));
  const { data } = await db.rpc('get_allowed_ai_models_for_workspace', { p_workspace_id: workspaceId });
  return (data as string[] | null) ?? [];
}

/**
 * Whether this install has what a platform's answers come from: Claude's from an AI provider that
 * serves Anthropic models, every other platform's from Bright Data.
 */
export function canRunPlatform(platform: string, env: Record<string, string | undefined> = process.env): boolean {
  if (platform === 'claude') return servesVendor('anthropic', env);
  return Boolean(env.BRIGHTDATA_API_KEY?.trim());
}
