import { route } from '@/lib/route'
import { requireAiTraffic } from '@/lib/ai-traffic/route-context'
import { loadAiTrafficOverview } from '@/lib/ai-traffic/overview'

/**
 * GET /api/ai-traffic/overview?workspaceSlug=&startDate=&endDate=&platform=
 *
 * The whole AI Traffic Analytics tab in one response: KPIs, the chart series, and the platform,
 * country, bot-type and status-code cuts. One Redis read for the workspace context, one for the
 * cached payload; on a miss, one Tinybird pipe (ai_traffic_overview).
 */
export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  requireAiTraffic(ws)
  const sp = req.nextUrl.searchParams
  const data = await time('view', loadAiTrafficOverview(workspaceId, {
    startDate: sp.get('startDate'),
    endDate: sp.get('endDate'),
    platform: sp.get('platform'),
  }))
  return data
})
