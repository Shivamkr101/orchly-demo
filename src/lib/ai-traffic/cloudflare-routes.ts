/**
 * Which Cloudflare Worker routes belong to an Orchly tracking connection. Pure, so the removal the
 * disconnect and redeploy flows run (cloudflare-client.ts) is decided by code that can be tested.
 */
import { z } from 'zod'

const trackerConfig = z.object({
  tracked_domains: z.array(z.string()).optional(),
  domain: z.string().optional(),
})

/**
 * The domains a Cloudflare connection routes through its Worker. Connections store
 * `tracked_domains`; a bare `domain` is read too so a row in either shape is fully removed.
 */
export function trackedDomains(config: unknown): string[] {
  const parsed = trackerConfig.safeParse(config)
  if (!parsed.success) return []
  const all = [...(parsed.data.tracked_domains ?? []), ...(parsed.data.domain ? [parsed.data.domain] : [])]
  return [...new Set(all.filter(Boolean))]
}

/** The route pattern the connect flow creates for a domain. */
export function routePattern(domain: string): string {
  return `${domain}/*`
}

const routeList = z.object({
  result: z.array(z.object({ id: z.string(), pattern: z.string(), script: z.string().nullish() })).nullish(),
})

/**
 * Ids of the routes this Worker was given for these domains. A route the customer pointed at the
 * Worker by hand, or one on another domain, is theirs and is left alone.
 */
export function workerRouteIds(routesResponse: unknown, workerName: string, domains: string[]): string[] {
  const patterns = new Set(domains.map(routePattern))
  const routes = routeList.safeParse(routesResponse).data?.result ?? []
  return routes.filter((r) => r.script === workerName && patterns.has(r.pattern)).map((r) => r.id)
}
