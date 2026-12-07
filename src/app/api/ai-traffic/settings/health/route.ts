import { NextResponse } from 'next/server'
import { route } from '@/lib/route'
import { queryPipe } from '@/lib/tinybird/query'
import { withViewCache } from '@/lib/cache/redis-cache'
import { log } from '@/lib/log'
import { requireAiTraffic } from '@/lib/ai-traffic/route-context'
import { todayUtc } from '@/lib/ai-traffic/window'
import { utcDay } from '@/lib/dates/utc'

const DAY_MS = 86_400_000

interface Health {
  lastEventAt: string | null
  lastEventPlatform: string | null
  lastEventType: string | null
  events7d: number
  bot7d: number
  human7d: number
  events30d: number
}

/**
 * GET /api/ai-traffic/settings/health?workspace=slug
 * "Is tracking actually flowing?" for the AI Traffic Settings page: when the last event arrived plus
 * 7- and 30-day volume (bot vs human). Plan-gated like every AI Traffic read, and cached for five
 * minutes under the 'traffic' data version, which ingest bumps.
 */
export const GET = route({ cache: true }, async ({ ws, workspaceId: workspace_id, time }) => {
  requireAiTraffic(ws)
  // The Settings page shows "no events yet" rather than an error when the check itself fails.
  try {
    const now = Date.now()
    const date_to = todayUtc(now)

    const health = await time('view', withViewCache<Health>({
      workspaceId: workspace_id,
      domain: 'traffic',
      view: 'ai-traffic-health',
      params: { date_to },
      ttlSeconds: 300,
      isEmpty: (h) => !h.lastEventAt,
      compute: async () => {
        const [kpiRows, lastRows] = await Promise.all([
          // 'current' = the last 7 days; 'previous' = the 23 before, so both add up to 30.
          queryPipe<{ period: string; bot_visits: number; human_visits: number; total_visits: number }>('ai_traffic_kpis', {
            workspace_id, date_from: utcDay(now - 6 * DAY_MS), date_to, prev_date_from: utcDay(now - 29 * DAY_MS),
          }).catch(() => []),
          queryPipe<{ visited_at: string; bot_platform: string; visitor_type: string }>('ai_traffic_audit_logs', { workspace_id, limit: 1 }).catch(() => []),
        ])
        const cur = kpiRows.find((r) => r.period === 'current')
        const prev = kpiRows.find((r) => r.period === 'previous')
        const num = (v: number | undefined) => Number(v ?? 0)
        const last = lastRows[0] ?? null
        return {
          lastEventAt: last?.visited_at ?? null,
          lastEventPlatform: last?.bot_platform || null,
          lastEventType: last?.visitor_type || null,
          events7d: num(cur?.total_visits),
          bot7d: num(cur?.bot_visits),
          human7d: num(cur?.human_visits),
          events30d: num(cur?.total_visits) + num(prev?.total_visits),
        }
      },
    }))
    return health
  } catch (error) {
    void log.error('AI traffic health check failed', error, { route: 'ai-traffic/settings/health', workspace_id })
    return NextResponse.json({ error: 'health check failed', lastEventAt: null }, { headers: { 'Cache-Control': 'no-store' } })
  }
})
