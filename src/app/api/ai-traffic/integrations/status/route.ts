import { z } from 'zod'
import type { Json } from '@/types/database'
import { log } from '@/lib/log'
import { route, RouteError } from '@/lib/route'

/**
 * Which source is tracking AI traffic for this workspace.
 *
 * The answer comes from `workspaces.ai_traffic_method`, an explicit choice, and nothing else. It is
 * never inferred from the connections: GA is also connected for organic web analytics, and a GA
 * connection cannot say whether it is the chosen tracker or just there for that.
 */
const logger = log.child({ route: 'ai-traffic/integrations/status' })

/** Every tracking method a workspace can choose. PUT refuses anything else. */
const METHODS = ['cloudflare', 'vercel', 'wordpress', 'framer', 'webflow', 'squarespace', 'wix', 'ghost', 'google_analytics']

interface ConnectionRow {
  id: string
  name: string | null
  provider: string
  provider_category: string | null
  config: Json | null
  created_at: string | null
}

/** The config keys this route reads, across GA, WordPress and plugin connections. */
const StatusConfig = z
  .object({
    property_id: z.string().nullable(),
    last_synced_at: z.string().nullable(),
    status: z.string(),
    siteUrl: z.string().nullable(),
    lastSeenAt: z.string().nullable(),
    domain: z.string().nullable(),
    last_sync_at: z.string().nullable(),
  })
  .partial()
  .catch({})

const statusConfig = (config: Json | null | undefined) => StatusConfig.parse(config ?? {})

/**
 * GET: one Redis read for the workspace context, then one parallel wave: the chosen method and every
 * active tracking-capable connection, from which the method's own connection is picked in memory.
 * Not plan-gated: the setup screen reads it on any plan.
 *
 * The connection's raw config is never returned: nothing in the browser read it, and for some
 * methods it holds credentials.
 */
export const GET = route({}, async ({ db: admin, workspaceId, time }) => {
  const [{ data: workspace, error: workspaceError }, { data: conns, error: connErr }] = await time('db', Promise.all([
    admin.from('workspaces').select('ai_traffic_method').eq('id', workspaceId).single(),
    admin
      .from('connections')
      .select('id, name, provider, provider_category, config, created_at')
      .eq('workspace_id', workspaceId)
      .eq('is_active', true)
      .in('provider', METHODS)
      .order('created_at', { ascending: false }),
  ]))

  if (workspaceError || !workspace) {
    if (workspaceError) logger.error('Error fetching workspace', workspaceError, { workspace_id: workspaceId })
    return { integration: null }
  }
  if (connErr) logger.error('Error fetching AI Traffic connections', connErr, { workspace_id: workspaceId })

  const method = workspace.ai_traffic_method
  const connections: ConnectionRow[] = conns ?? []

  /*
   * Is Google Analytics usable at all? GA is the one method with no setup step of its own, so the
   * picker says "Connect" instead of "Use this" when there is no GA connection.
   */
  const gaConn = connections.find((c) => c.provider === 'google_analytics') ?? null
  const gaConnected = !!gaConn
  const gaConfig = statusConfig(gaConn?.config)
  const gaHasProperty = !!gaConfig.property_id

  // Nothing chosen yet: the Settings page shows the method picker. Existing workspaces see this
  // until they pick, which is deliberate: asking once beats guessing wrong.
  if (!method) return { integration: null, gaConnected, gaHasProperty }

  // GA4-backed tracking: the backing record is the OAuth connection.
  if (method === 'google_analytics') {
    const propertyId = gaConfig.property_id ?? null
    return {
      gaConnected,
      gaHasProperty,
      integration: {
        platform: 'google_analytics',
        // Chosen but not usable yet: the UI surfaces this instead of a false "Active".
        configured: !!propertyId,
        needsSetup: !gaConn ? 'not_connected' : !propertyId ? 'no_property' : null,
        domain: null,
        lastSync: gaConfig.last_synced_at ?? null,
        connectedAt: gaConn?.created_at ?? null,
        cmsPlatform: null,
      },
    }
  }

  // Everything else is a plugin/worker integration keyed by provider, newest first. WordPress
  // only tracks through the plugin: a row exists as soon as a key is generated, so the row alone
  // is not "configured"; the plugin has to have connected with that key.
  const isWordPress = method === 'wordpress'
  const connection = connections.find((c) => c.provider === method && (!isWordPress || c.provider_category === 'plugin')) ?? null
  const config = statusConfig(connection?.config)
  const configured = isWordPress ? !!connection && config.status === 'connected' : !!connection

  return {
    gaConnected,
    gaHasProperty,
    integration: {
      platform: method,
      configured,
      needsSetup: configured ? null : 'not_connected',
      // Vercel and other plugin connections start pending and turn active on their first tracked visit.
      pending: configured && !isWordPress && config.status === 'pending',
      domain: isWordPress ? (config.siteUrl ?? null) : (config.domain || config.siteUrl || null),
      lastSync: isWordPress ? (config.lastSeenAt ?? null) : (config.last_sync_at ?? null),
      connectedAt: connection?.created_at ?? null,
      cmsPlatform: null,
    },
  }
})

const PutBody = z.object({ method: z.string().nullable().optional() }).catch({})

/**
 * PUT: choose (or clear) the tracking source. Body: { workspaceSlug, method }.
 * `method: null` clears it and puts the workspace back to "not configured".
 */
export const PUT = route({ body: PutBody }, async ({ body, db, workspaceId }) => {
  const method = body.method ?? null
  if (method !== null && !METHODS.includes(method)) throw new RouteError(400, `Unknown tracking method: ${method}`)

  /*
   * GA is chosen rather than connected here, so it is the one method that can be selected for a
   * workspace that has no GA connection at all. Refuse instead: a tracking source that cannot
   * read anything is worse than none, because the dashboard then blames an empty site.
   */
  if (method === 'google_analytics') {
    const { data: ga } = await db
      .from('connections')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('provider', 'google_analytics')
      .eq('is_active', true)
      .maybeSingle()
    if (!ga) throw new RouteError(409, 'Connect Google Analytics in Settings → Integrations before using it for AI traffic.')
  }

  const { error } = await db
    .from('workspaces')
    .update({ ai_traffic_method: method, updated_at: new Date().toISOString() })
    .eq('id', workspaceId)
  if (error) throw error
  return { ok: true, method }
})
