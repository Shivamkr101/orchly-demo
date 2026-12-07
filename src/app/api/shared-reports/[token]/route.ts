// GET /api/shared-reports/<token>: the shared report row, its white-label branding and range, public
// by token. The first load from each viewer in a day counts as a view (isNewView).
import { z } from 'zod'
import { route } from '@/lib/route'
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin'
import { findSharedReport, reportRange } from '@/lib/reports/shared/find'
import { isNewView } from '@/lib/reports/shared/views'
import { requestIp } from '@/lib/security/request-ip'

export const GET = route({
  access: 'public', params: z.object({ token: z.string() }),
}, async ({ req, params }) => {
  const db = getSupabaseAdmin()
  const report = await findSharedReport(db, params.token)

  if (await isNewView(report.id, requestIp(req.headers))) {
    await db.rpc('increment_shared_report_views', { p_report_id: report.id })
  }

  const { data: organization } = await db
    .from('organizations').select('white_label_logo_url, white_label_organization_name, name').eq('id', report.organization_id).single()
  const { data: brandProfile } = await db
    .from('brand_profiles').select('brand_name, brand_url').eq('workspace_id', report.workspace_id).single()
  const { startDate, endDate } = reportRange(report)

  return {
    // Anyone with the link reads this: the fields the page shows, never the organization, creator or token.
    report: {
      id: report.id,
      title: report.title,
      time_period: report.time_period,
      start_date: report.start_date,
      end_date: report.end_date,
      included_sections: report.included_sections,
    },
    branding: {
      logo_url: organization?.white_label_logo_url || null,
      organization_name: organization?.white_label_organization_name || organization?.name || null,
    },
    workspace: {
      primary_brand_name: brandProfile?.brand_name ?? null,
      primary_brand_domain: brandProfile?.brand_url ?? null,
    },
    dateRange: { start: startDate, end: endDate },
  }
})
