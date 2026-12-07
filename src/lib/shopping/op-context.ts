/**
 * The shopping readers' context for an operation (lib/ops, lib/metrics): the plan check, the period
 * and the ShoppingContext the Shopping page builds, from plain inputs instead of a request.
 */
import { buildShoppingContext } from './api-context';
import { workspaceCanAccess } from '@/lib/entitlements/server';
import { resolvePeriod } from '@/lib/insight/period';
import { normalisePlatforms } from '@/lib/api/params';
import { OpError } from '@/lib/ops/types';
import type { Db } from '@/lib/supabase/db';

export async function shoppingFor(db: Db, workspaceId: string, input: Record<string, unknown>) {
  const { allowed } = await workspaceCanAccess(db, workspaceId, 'shopping');
  if (!allowed) throw new OpError('forbidden', 'This plan does not include AI shopping.', undefined, 'Upgrade the plan to see shopping answers.');
  const sp = new URLSearchParams(Object.entries(input).filter(([, v]) => typeof v === 'string' && v) as [string, string][]);
  const period = resolvePeriod({ date_from: (input.date_from as string) ?? undefined, date_to: (input.date_to as string) ?? undefined });
  const platforms = normalisePlatforms(sp.get('platform'));
  const shop = await buildShoppingContext(db, workspaceId, sp, {
    startDate: period.from,
    endDate: period.to,
    platform: platforms.length ? platforms.join(',') : null,
    topicId: sp.get('topic_id'),
    brandName: sp.get('brand_name'),
    brandDomain: sp.get('brand_domain'),
    granularity: sp.get('granularity') ?? undefined,
  });
  return { period, shop };
}
