import { z } from 'zod';
import { route } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { findSharedReport } from '@/lib/reports/shared/find';
import { loadSharedReportData } from '@/lib/reports/shared/load';

/** GET /api/shared-reports/<token>/data: the shared report's data (ReportData), public by token. */
export const GET = route({
  access: 'public', params: z.object({ token: z.string() }),
}, async ({ params }) => {
  const db = getSupabaseAdmin();
  return loadSharedReportData(db, await findSharedReport(db, params.token));
});
