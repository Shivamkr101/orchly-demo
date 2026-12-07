import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { envelope } from '@/lib/perception/api';
import { ensureSettings, resolvePlatforms } from '@/lib/perception/context';
import { ALL_PLATFORMS } from '@/lib/entitlements/platforms';
import { entitledPlatforms } from '@/lib/entitlements/server';
import { reconcilePrompts } from '@/lib/perception/reconcile';
import type { TablesUpdate } from '@/types/database';

export const GET = route({ cache: true }, async ({ db, workspaceId }) => {
  const settings = await ensureSettings(db, workspaceId);
  const entitled = await entitledPlatforms(db, workspaceId);
  return envelope({ settings, entitled, effectivePlatforms: resolvePlatforms(settings.platforms, entitled) });
});

/** Switch weekly runs on/off, pick platforms, competitors, country or category. */
export const PATCH = route({
  body: z.object({ enabled: z.unknown(), platforms: z.unknown(), competitor_ids: z.unknown(), category: z.unknown(), country: z.unknown() }),
}, async ({ body, db, workspaceId, userId }) => {
  const patch: TablesUpdate<'perception_settings'> = { updated_at: new Date().toISOString() };
  if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
  if (Array.isArray(body.platforms)) patch.platforms = body.platforms.filter((p): p is string => (ALL_PLATFORMS as readonly unknown[]).includes(p));
  if (Array.isArray(body.competitor_ids)) patch.competitor_ids = body.competitor_ids.filter((x): x is string => typeof x === 'string').slice(0, 10);
  if (typeof body.category === 'string') patch.category = body.category.trim().slice(0, 120) || null;
  if (typeof body.country === 'string') {
    if (!/^[A-Z]{2}$/.test(body.country)) throw new RouteError(400, 'country must be a 2-letter code');
    patch.country = body.country;
  }
  // A competitor change rewrites fact questions with a model call (reconcilePrompts).
  if ('competitor_ids' in patch) {
    const limited = await limitSpend('model', { userId, workspaceId });
    if (limited) return limited;
  }
  await ensureSettings(db, workspaceId);
  const { data, error } = await db.from('perception_settings').update(patch).eq('workspace_id', workspaceId).select('*').single();
  if (error) throw new Error(error.message);
  // A new competitor pick takes effect in the set now, not at the next weekly run.
  if ('competitor_ids' in patch) await reconcilePrompts(db, workspaceId).catch(() => undefined);
  return envelope(data);
});
