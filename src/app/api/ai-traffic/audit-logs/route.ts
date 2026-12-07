import { NextResponse } from 'next/server'
import { route } from '@/lib/route'
import { requireAiTraffic } from '@/lib/ai-traffic/route-context'
import { loadTrafficLog } from '@/lib/ai-traffic/audit-log'

/**
 * GET /api/ai-traffic/audit-logs?workspaceSlug=&page=&limit=&platform=&visitorType=&statusCode=&search=&startDate=&endDate=
 *
 * One page of individual visits for the Traffic log tab, newest first, with the total matching
 * count, fetched in parallel.
 * Never browser-cached: a log that reaches today should show the visit that just happened.
 */
export const GET = route({}, async ({ req, ws, workspaceId, time }) => {
  requireAiTraffic(ws)
  const sp = req.nextUrl.searchParams
  const data = await time('view', loadTrafficLog(workspaceId, {
    page: Number(sp.get('page') || 1),
    limit: Number(sp.get('limit') || 25),
    platform: sp.get('platform'),
    visitorType: sp.get('visitorType'),
    statusCode: sp.get('statusCode'),
    search: sp.get('search'),
    startDate: sp.get('startDate'),
    endDate: sp.get('endDate'),
  }))
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-cache' } })
})
