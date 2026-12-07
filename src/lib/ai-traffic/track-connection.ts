/**
 * Which connection a track request belongs to. The WordPress plugin signs its requests and never
 * sends its key; every other sender authenticates with X-API-Key.
 */
import type { Db } from '@/lib/supabase/db'
import type { Json } from '@/types/database'
import { log } from '@/lib/log'
import { authenticatePluginRequest, pluginAuthError } from '@/lib/wordpress/connection'
import { findSecretByApiKey, hashIntegrationApiKey } from './api-key-lookup'

const logger = log.child({ route: 'ai-traffic/track' })

/** The part of a connection's config the track route reads: the pending -> active flip. */
type TrackConnectionConfig = { [key: string]: Json | undefined }

export interface TrackConnection {
  id: string
  workspace_id: string
  platform: string
  domain: string | undefined
  is_active: boolean
  config: TrackConnectionConfig | null
}

export type TrackAuth =
  | { ok: true; connection: TrackConnection; signed: boolean }
  | { ok: false; reason: 'signature'; error: string }
  | { ok: false; reason: 'missing_key' | 'unknown_key' }

function asConfig(config: Json | null): TrackConnectionConfig | null {
  return config && typeof config === 'object' && !Array.isArray(config) ? config : null
}

function fromRow(conn: { id: string; workspace_id: string | null; provider: string; config: Json | null; is_active: boolean | null }): TrackConnection {
  const config = asConfig(conn.config)
  return {
    id: conn.id,
    workspace_id: conn.workspace_id ?? '',
    platform: conn.provider,
    domain: typeof config?.domain === 'string' ? config.domain : undefined,
    is_active: !!conn.is_active,
    config,
  }
}

const CONNECTION_COLUMNS = 'id, workspace_id, provider, config, is_active'

/**
 * Resolve the request's connection. `rawBody` is the exact request text, which a plugin signature
 * covers. A key is matched through its secret first, then through the api_key_hash older
 * connections keep in their config.
 */
export async function authenticateTrackRequest(
  db: Db,
  request: Parameters<typeof authenticatePluginRequest>[1],
  rawBody: string,
): Promise<TrackAuth> {
  if (request.headers.has('x-orchly-signature')) {
    const auth = await authenticatePluginRequest(db, request, rawBody)
    if (!auth.ok) return { ok: false, reason: 'signature', error: pluginAuthError(auth.reason) }
    return {
      ok: true,
      signed: true,
      connection: {
        id: auth.plugin.connectionId,
        workspace_id: auth.plugin.workspaceId,
        platform: 'wordpress',
        domain: undefined,
        is_active: true,
        // A JSON copy: the plugin's typed config is written back as a plain JSON column value.
        config: JSON.parse(JSON.stringify(auth.plugin.config)),
      },
    }
  }

  const apiKey = request.headers.get('X-API-Key')
  if (!apiKey) return { ok: false, reason: 'missing_key' }

  // Matched by hash: a filter on the plaintext would put the live key in the request URL and so in
  // the Supabase logs.
  const { data: secret, error: secretError } = await findSecretByApiKey(db, apiKey)
  if (secretError) logger.error('Secret lookup error', secretError)

  if (secret && !secretError) {
    const { data: conn, error: connError } = await db
      .from('connections')
      .select(CONNECTION_COLUMNS)
      .eq('secret_id', secret.id)
      .eq('provider_category', 'plugin')
      .eq('is_active', true)
      .maybeSingle()
    if (connError) logger.error('Connection lookup error', connError)
    if (conn && !connError) {
      logger.debug(`Found connection: ${conn.id} for provider: ${conn.provider}`)
      return { ok: true, signed: false, connection: fromRow(conn) }
    }
    logger.warn(`No active AI Traffic connection found for secret: ${secret.id}`)
  } else {
    logger.warn('No secret matches the supplied API key')
  }

  const { data: conn, error: connError } = await db
    .from('connections')
    .select(CONNECTION_COLUMNS)
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
    .contains('config', { api_key_hash: hashIntegrationApiKey(apiKey) })
    .maybeSingle()
  if (connError) logger.error('Fallback connection lookup error', connError)
  if (conn && !connError) {
    logger.debug(`Found connection via fallback: ${conn.id}`)
    return { ok: true, signed: false, connection: fromRow(conn) }
  }

  logger.warn('Invalid API key or integration not found')
  return { ok: false, reason: 'unknown_key' }
}
