import { route } from '@/lib/route'
import { requireAiTraffic } from '@/lib/ai-traffic/route-context'
import { loadAiTrafficPages } from '@/lib/ai-traffic/pages'

/**
 * GET /api/ai-traffic/pages?workspaceSlug=&startDate=&endDate=&platform=&sort=&dir=&search=&limit=&offset=
 *
 * One page of the AI Traffic > Pages table: per-page visitor kinds with their change vs the previous
 * period, sorted, searched and paginated server-side, plus the total number of matching pages.
 */
export const GET = route({ cache: true }, async ({ req, ws, workspaceId, time }) => {
  requireAiTraffic(ws)
  const sp = req.nextUrl.searchParams
  const data = await time('view', loadAiTrafficPages(workspaceId, {
    startDate: sp.get('startDate'),
    endDate: sp.get('endDate'),
    platform: sp.get('platform'),
    sort: sp.get('sort'),
    dir: sp.get('dir'),
    search: sp.get('search'),
    limit: Number(sp.get('limit') ?? 25),
    offset: Number(sp.get('offset') ?? 0),
  }))
  return data
})
