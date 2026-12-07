import { z } from 'zod'
import { route, RouteError } from '@/lib/route'
import { CloudflareTokenError, listZones } from '@/lib/ai-traffic/cloudflare-client'

export const dynamic = 'force-dynamic'

/**
 * POST /api/ai-traffic/integrations/cloudflare/zones  { apiToken }
 *
 * The sites this token can manage, so the user picks one instead of copying a Zone ID, an Account ID
 * and a domain out of the Cloudflare dashboard, where a mistyped 32-character id fails opaquely. One
 * `zones` call carries all three.
 *
 * POST, not GET: the token must not end up in a URL, where access logs, proxies and browser history
 * would keep it.
 */
export const POST = route({
  access: 'user',
  body: z.object({ apiToken: z.string().optional() }).catch({}),
}, async ({ body }) => {
  if (!body.apiToken) throw new RouteError(400, 'API token is required')
  try {
    const zones = await listZones(body.apiToken)
    if (!zones.length) throw new RouteError(400, 'This token has no sites. Check you selected the right account when creating it.')
    // A zone without an account id can't have a Worker deployed to it, so don't offer it.
    return { zones: zones.filter((z) => z.accountId) }
  } catch (error) {
    if (error instanceof CloudflareTokenError) throw new RouteError(400, error.message)
    throw error
  }
})
