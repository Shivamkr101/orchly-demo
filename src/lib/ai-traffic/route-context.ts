/**
 * The plan gate of the AI Traffic read routes. Membership is route()'s; the plan comes with the
 * workspace context, so this costs nothing.
 */
import { RouteError } from '@/lib/route/error';
import { canAccessFeature } from '@/lib/entitlements/features';
import type { WorkspaceContext } from '@/lib/workspace-context';

/**
 * AI Traffic is a Pro+ feature, enforced here so the API cannot be hit directly on a lower plan.
 * Routes that must answer on any plan (the tracking status the setup screen reads) skip it.
 */
export function requireAiTraffic(ws: Pick<WorkspaceContext, 'planName'>): void {
  if (!canAccessFeature(ws.planName, 'ai_traffic')) throw new RouteError(403, 'upgrade_required', 'upgrade_required');
}
