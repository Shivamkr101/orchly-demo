import type { WorkspaceContext } from '@/lib/workspace-context';
import type { RangeParams, TrackedBrand } from './queries';

/**
 * Shared pieces of the /api/ai-visibility/perception routes. Their clients read every success as
 * `{ success: true, data }`.
 */

/** The context's tracked brands in Perception's shape (own first). */
export function contextBrands(ctx: WorkspaceContext): TrackedBrand[] {
  return ctx.trackedBrands.map((b) => ({ id: b.brand_id, name: b.name, domain: b.domain, isOwn: b.kind === 'own' }));
}

/** A handler's answer in the envelope; a Response (a spend limit) passes through as is. */
export const envelope = (out: unknown) => (out instanceof Response ? out : { success: true, data: out });

export function rangeFrom(sp: URLSearchParams): RangeParams {
  const platform = (sp.get('platform') ?? sp.get('model') ?? '').split(',').map((s) => s.trim()).filter((s) => s && s !== 'all');
  return {
    date_from: sp.get('date_from') || undefined,
    date_to: sp.get('date_to') || undefined,
    platform: platform.length ? platform : undefined,
  };
}
