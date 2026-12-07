import { route } from '@/lib/route';
import { gaProperty } from '@/lib/ga4/dashboard';
import { gaGroupTable } from '@/lib/organic/groups';

export const dynamic = 'force-dynamic';

/**
 * GA4 "group by Content Group" view. Content groups are page-based, so they apply to GA4 pages exactly
 * like GSC pages. Topic clusters are keyword-based and stay GSC-only.
 */
export const GET = route({ cache: true }, async ({ req, ws, db, workspaceId, time }) => {
  const sp = req.nextUrl.searchParams;
  const propertyId = await time('property', gaProperty(ws, sp));
  return time('view', gaGroupTable({ workspaceId, propertyId, admin: db }, sp));
});
