import { route } from '@/lib/route'
import { withCache } from '@/lib/cache/redis-cache'

/**
 * GET /api/ai-traffic/workspace-domain?workspaceSlug=
 * The workspace's site (brand_profiles.brand_url), which the Pages tab prefixes to paths to link
 * each page. One cached query: the site almost never changes, so ten minutes of staleness is fine.
 */
export const GET = route({ cache: true }, async ({ db, workspaceId, time }) => {
  const domain = await time('db', withCache<string | null>(
    `ai-traffic-domain:${workspaceId}`,
    (v) => (v ? 600 : 60),
    async () => {
      const { data } = await db.from('brand_profiles').select('brand_url').eq('workspace_id', workspaceId).maybeSingle()
      return data?.brand_url || null
    },
  ))
  return { domain }
})
