/**
 * The Cloudflare AI-traffic integration: deploy a tracking Worker to the customer's zone (POST),
 * read its status and variables (GET), and disconnect it (DELETE). The customer's Cloudflare token
 * is used per request and never stored.
 */
import '@edition/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Json } from '@/types/database'
import { log } from '@/lib/log'
import { errorMessage } from '@/lib/errors'
import { route, RouteError } from '@/lib/route'
import { generateIntegrationApiKey, requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth'
import { openSecretValue, sealSecretRow } from '@/lib/crypto/connection-secrets'
import { buildWorkerScript, WORKER_VERSION } from '@/lib/ai-traffic/cloudflare-worker'
import {
  createWorkerRoute, deleteWorkerRoutes, deleteWorkerScript, deployWorker, validateCredentials,
} from '@/lib/ai-traffic/cloudflare-client'
import { trackedDomains } from '@/lib/ai-traffic/cloudflare-routes'
import { appUrl } from '@/lib/app-url'

const logger = log.child({ route: 'ai-traffic/integrations/cloudflare' })

const PostBody = z.object({
  apiToken: z.string().catch(''),
  zoneId: z.string().catch(''),
  accountId: z.string().catch(''),
  domain: z.string().catch(''),
})

/** The connection config this route writes. */
const WorkerConfig = z
  .object({
    worker_name: z.string(),
    account_id: z.string(),
    zone_id: z.string(),
    domain: z.string(),
    tracked_domains: z.array(z.string()),
    last_sync_at: z.string(),
    last_sync_status: z.string(),
    status: z.string(),
  })
  .partial()
  .catch({})

const workerConfig = (config: Json | null) => WorkerConfig.parse(config ?? {})

/**
 * Remove a Worker and the routes it was given for every tracked domain. Throws when Cloudflare
 * refuses; the caller decides whether that blocks it. Returns false when the config names no Worker.
 */
async function removeWorker(apiToken: string, cfg: z.infer<typeof WorkerConfig>): Promise<boolean> {
  if (!cfg.worker_name || !cfg.account_id) return false
  if (cfg.zone_id) await deleteWorkerRoutes(apiToken, cfg.zone_id, trackedDomains(cfg), cfg.worker_name)
  await deleteWorkerScript(apiToken, cfg.account_id, cfg.worker_name)
  return true
}

export const POST = route({ body: PostBody }, async ({ body, db: admin, workspaceId, userId }) => {
  const { apiToken, zoneId, accountId, domain } = body

  // Edit access required: this deploys a Worker and stores a key.
  await requireIntegrationEditor(admin, workspaceId, userId)

  const { data: existingConnection } = await admin
    .from('connections')
    .select('id, config, is_active, secret_id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'cloudflare')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const workerName = `orchly-ai-traffic-${workspaceId.slice(0, 8)}`
  const existingConfig = workerConfig(existingConnection?.config ?? null)
  const isSameWorker = existingConfig.worker_name === workerName

  // Redeploying the same Worker keeps its connection and its key, so the Worker's variables stay valid.
  let existingApiKey: string | null = null
  let existingConnectionId: string | null = null
  if (existingConnection && isSameWorker) {
    existingConnectionId = existingConnection.id
    if (existingConnection.secret_id) {
      const { data: existingSecret } = await admin
        .from('secrets')
        .select('secret_value')
        .eq('id', existingConnection.secret_id)
        .single()
      existingApiKey = openSecretValue(existingConnection.secret_id, existingSecret?.secret_value) || null
    }
  }

  if (existingConnection && !isSameWorker && existingConfig.worker_name && existingConfig.account_id && apiToken) {
    try {
      await removeWorker(apiToken, existingConfig)
    } catch (error) {
      logger.warn('Failed to clean up old worker', { workspace_id: workspaceId, err: errorMessage(error) })
    }
    await admin.from('connections').update({ is_active: false }).eq('id', existingConnection.id)
  }

  const validation = await validateCredentials(apiToken, zoneId)
  if (!validation.valid) {
    return NextResponse.json({ error: 'Invalid Cloudflare credentials', details: validation.error }, { status: 400 })
  }

  // A new key is stored before anything is deployed: a Worker sending a key no saved secret
  // matches would run on the customer's site and be tracked by nobody.
  const integrationApiKey = existingApiKey || generateIntegrationApiKey('orchly_')
  let createdSecretId: string | null = null
  if (!existingApiKey) {
    const { data: secret, error: secretError } = await admin
      .from('secrets')
      .insert({ ...sealSecretRow(integrationApiKey), workspace_id: workspaceId, provider: 'cloudflare', key_name: 'api_key' })
      .select('id')
      .single()
    if (secretError || !secret) {
      await logger.error('Failed to store API key', secretError, { workspace_id: workspaceId })
      return NextResponse.json(
        { error: 'Could not save the tracking key', details: 'Nothing was deployed to Cloudflare. Try connecting again.' },
        { status: 500 },
      )
    }
    createdSecretId = secret.id
  }
  const discardCreatedSecret = async () => {
    if (createdSecretId) await admin.from('secrets').delete().eq('id', createdSecretId)
  }

  const worker = buildWorkerScript(appUrl())
  const deployment = await deployWorker({ apiToken, accountId, workerName, workspaceId, integrationApiKey, script: worker.script })
  if (!deployment.success) {
    await discardCreatedSecret()
    return NextResponse.json({ error: 'Failed to deploy Worker', details: deployment.error }, { status: 500 })
  }

  await createWorkerRoute(apiToken, zoneId, domain, workerName)

  const secretId = createdSecretId ?? existingConnection?.secret_id

  const config = {
    zone_id: zoneId,
    account_id: accountId,
    worker_name: workerName,
    tracked_domains: [domain],
    webhook_url: `${appUrl()}/api/ai-traffic/track`,
    last_sync_at: new Date().toISOString(),
    last_sync_status: 'success',
    status: 'active',
    worker_version: WORKER_VERSION,
    worker_middleware: worker.middleware,
  }
  const { error: dbError } = existingConnectionId
    ? await admin.from('connections').update({ is_active: true, secret_id: secretId, config }).eq('id', existingConnectionId)
    : await admin.from('connections').insert({
        workspace_id: workspaceId,
        provider: 'cloudflare',
        name: `Cloudflare - ${domain}`,
        integration_type: 'api_key',
        provider_category: 'plugin',
        secret_id: secretId,
        is_active: true,
        config,
      })
  if (dbError) {
    await logger.error('Failed to store integration', dbError, { workspace_id: workspaceId })
    if (!createdSecretId) {
      // The Worker sends the key the saved connection already holds, so saving again completes it.
      return NextResponse.json(
        { error: 'Could not save the Cloudflare connection', details: 'The Worker was updated, but Orchly could not save the connection. Connect again to finish.' },
        { status: 500 },
      )
    }
    // Its key belongs to no saved connection, so the new Worker would track nothing: take it down.
    try {
      await removeWorker(apiToken, { worker_name: workerName, account_id: accountId, zone_id: zoneId, tracked_domains: [domain] })
      await discardCreatedSecret()
      return NextResponse.json(
        { error: 'Could not save the Cloudflare connection', details: 'Nothing was left on your Cloudflare account. Try connecting again.' },
        { status: 500 },
      )
    } catch (error) {
      await logger.error('Rollback of the new Worker failed', error, { workspace_id: workspaceId })
      return NextResponse.json(
        {
          error: 'Could not save the Cloudflare connection',
          details: `The Worker ${workerName} is deployed on your Cloudflare account but is not tracking. Delete it under Workers & Pages in Cloudflare, then connect again.`,
        },
        { status: 500 },
      )
    }
  }

  // A redeploy onto another domain or zone leaves the Worker's old route sending traffic it no
  // longer reports under; removed only now that the new setup is saved.
  if (existingConnection && isSameWorker && existingConfig.zone_id) {
    const oldZoneId = existingConfig.zone_id
    const stale = trackedDomains(existingConfig).filter((d) => oldZoneId !== zoneId || d !== domain)
    try {
      await deleteWorkerRoutes(apiToken, oldZoneId, stale, workerName)
    } catch (error) {
      logger.warn('Stale route cleanup failed', { workspace_id: workspaceId, err: errorMessage(error) })
    }
  }

  // The variables are returned even when they were set automatically, so the user can check them.
  return {
    message: deployment.envVarsSet
      ? 'Cloudflare Worker deployed successfully with environment variables configured'
      : 'Cloudflare Worker deployed successfully. Environment variables need to be set manually.',
    workerName,
    domain,
    envVarsSet: deployment.envVarsSet,
    envVars: { WORKSPACE_ID: workspaceId, API_KEY: integrationApiKey },
    estimatedDelay: '2-3 minutes for traffic data to appear',
  }
})

/** Membership required: this returns the Worker's tracking API key. */
export const GET = route({}, async ({ db: admin, workspaceId }) => {

  const { data: connection, error } = await admin
    .from('connections')
    .select('id, name, config, secret_id, is_active, created_at, updated_at')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'cloudflare')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
    .single()

  if (error || !connection) return { connected: false, message: 'No Cloudflare integration found' }

  let apiKey: string | null = null
  if (connection.secret_id) {
    const { data: secret } = await admin
      .from('secrets')
      .select('secret_value')
      .eq('id', connection.secret_id)
      .eq('workspace_id', workspaceId)
      .single()
    apiKey = openSecretValue(connection.secret_id, secret?.secret_value) || null
  }

  const config = workerConfig(connection.config)
  return {
    connected: true,
    integration: {
      workerName: config.worker_name,
      domains: config.tracked_domains,
      lastSync: config.last_sync_at,
      status: config.last_sync_status || config.status,
      envVars: apiKey
        ? { WORKSPACE_ID: { name: 'WORKSPACE_ID', value: workspaceId }, API_KEY: { name: 'API_KEY', value: apiKey } }
        : undefined,
    },
  }
})

const DeleteBody = z.object({ apiToken: z.string().optional().catch(undefined) }).catch({})

/**
 * Disconnect. The Worker itself is deleted from Cloudflare only when the body carries the token,
 * since Orchly does not keep it; the connection is deactivated either way.
 */
export const DELETE = route({ body: DeleteBody }, async ({ body, db: admin, workspaceId, userId }) => {
  await requireIntegrationEditor(admin, workspaceId, userId)
  const apiToken = body.apiToken || null

  const { data: connection } = await admin
    .from('connections')
    .select('id, config')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'cloudflare')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
    .single()

  if (!connection) throw new RouteError(404, 'Cloudflare integration not found')

  const cfg = workerConfig(connection.config)
  let workerRemoved = false
  if (apiToken) {
    try {
      workerRemoved = await removeWorker(apiToken, cfg)
    } catch (error) {
      // Disconnecting in Orchly still goes ahead; the message says what is left to do.
      logger.warn('Worker removal failed', { workspace_id: workspaceId, err: errorMessage(error) })
    }
  }

  const { error: updateError } = await admin
    .from('connections')
    .update({ is_active: false })
    .eq('workspace_id', workspaceId)
    .eq('provider', 'cloudflare')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')

  if (updateError) throw updateError

  // workerRemoved and workerName let the drawer show the manual clean-up steps when the Worker stays.
  return {
    workerRemoved,
    workerName: cfg.worker_name ?? null,
    message: workerRemoved
      ? 'Integration removed successfully. Worker deleted from Cloudflare.'
      : 'Integration removed from Orchly. Note: Worker still exists in Cloudflare. You may want to delete it manually from Cloudflare Dashboard.',
  }
})
