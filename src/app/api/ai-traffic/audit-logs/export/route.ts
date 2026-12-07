import { route } from '@/lib/route'
import { requireAiTraffic } from '@/lib/ai-traffic/route-context'
import { trafficLogCsvStream } from '@/lib/ai-traffic/audit-log'
import { todayUtc } from '@/lib/ai-traffic/window'

export const maxDuration = 60

/**
 * GET /api/ai-traffic/audit-logs/export?workspaceSlug=&platform=&search=&startDate=&endDate=...
 *
 * The Traffic log as CSV: every visit matching the filters (up to EXPORT_MAX_ROWS), streamed in
 * batches, not only the page on screen. The browser downloads it directly from a link.
 */
export const GET = route({}, async ({ req, ws, workspaceId }) => {
  requireAiTraffic(ws)
  const sp = req.nextUrl.searchParams
  const stream = trafficLogCsvStream(workspaceId, {
    platform: sp.get('platform'),
    visitorType: sp.get('visitorType'),
    statusCode: sp.get('statusCode'),
    search: sp.get('search'),
    startDate: sp.get('startDate'),
    endDate: sp.get('endDate'),
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="ai-traffic-log-${todayUtc()}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
})
