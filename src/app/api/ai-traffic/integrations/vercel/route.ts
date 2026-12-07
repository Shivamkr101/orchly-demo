/**
 * The Vercel AI-traffic integration. POST checks the token and project, stores a key and sets it as
 * ORCHLY_API_KEY on the project, and returns the middleware for the customer to commit; Orchly never
 * deploys to their project. GET reads the status (and the file again), DELETE disconnects.
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { log } from '@/lib/log'
import { errorMessage } from '@/lib/errors'
import { route } from '@/lib/route'
import { VercelClient } from '@/lib/ai-traffic/vercel-client'
import { generateIntegrationApiKey, requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth'
import { VERCEL_MIDDLEWARE_PATH, generateVercelMiddleware } from '@/lib/ai-traffic/vercel-middleware-template'
import { sealSecretRow } from '@/lib/crypto/connection-secrets'
import { appUrl } from '@/lib/app-url'

const logger = log.child({ route: 'ai-traffic/integrations/vercel' })

const PostBody = z.object({
  apiToken: z.string().catch(''),
  teamId: z.string().optional().catch(undefined),
  projectId: z.string().catch(''),
})

const VercelConfig = z
  .object({
    project_name: z.string(),
    project_id: z.string(),
    last_sync_at: z.string(),
    last_sync_status: z.string(),
    status: z.string(),
  })
  .partial()
  .catch({})

export const POST = route({ body: PostBody }, async ({ body, db: admin, workspaceId, userId }) => {
  const { apiToken, teamId, projectId } = body

  // Edit access required: this stores a key and sets a variable on the customer's project.
  await requireIntegrationEditor(admin, workspaceId, userId)

  const vercel = new VercelClient(apiToken)
  const tokenValidation = await vercel.validateToken()
  if (!tokenValidation.valid) {
    return NextResponse.json({
      error: 'Invalid Vercel API token',
      details: tokenValidation.error
    }, { status: 400 })
  }

  let project
  try {
    project = await vercel.getProject(projectId, teamId)
  } catch {
    return NextResponse.json({
      error: 'Cannot access project',
      details: 'Make sure the API token has access to this project'
    }, { status: 403 })
  }

  // The key is stored before Vercel is touched: middleware sending a key that no saved secret
  // matches would run on every request of the customer's site and be tracked by nobody.
  const integrationApiKey = generateIntegrationApiKey('orchly_vercel_')
  const { data: secret, error: secretError } = await admin
    .from('secrets')
    .insert({
      ...sealSecretRow(integrationApiKey),
      workspace_id: workspaceId,
      provider: 'vercel',
      key_name: 'api_key',
    })
    .select('id')
    .single()
  if (secretError || !secret) {
    await logger.error('Failed to store API key', secretError, { workspace_id: workspaceId })
    return NextResponse.json({
      error: 'Could not save the tracking key',
      details: 'Nothing was changed in your Vercel project. Try connecting again.'
    }, { status: 500 })
  }
  const discardSecret = async () => {
    await admin.from('secrets').delete().eq('id', secret.id)
  }

  // Vercel refuses a second variable with the same key, so a previous key is replaced.
  try {
    const existingEnvs = await vercel.getEnvironmentVariables(projectId, teamId)
    const orchlyEnv = existingEnvs.envs?.find((env) => env.key === 'ORCHLY_API_KEY')
    if (orchlyEnv) await vercel.deleteEnvironmentVariable(projectId, orchlyEnv.id, teamId)
  } catch (error) {
    // Setting the variable below still runs and reports its own failure.
    logger.info('Could not check existing env vars', { workspace_id: workspaceId, err: errorMessage(error) })
  }

  try {
    await vercel.setEnvironmentVariable(
      projectId,
      'ORCHLY_API_KEY',
      integrationApiKey,
      teamId,
      ['production', 'preview', 'development']
    )
  } catch (error) {
    await logger.error('Vercel set env var failed', error, { workspace_id: workspaceId })
    await discardSecret()
    return NextResponse.json({
      error: 'Failed to set environment variable'
    }, { status: 500 })
  }

  const { error: dbError } = await admin
    .from('connections')
    .insert({
      workspace_id: workspaceId,
      provider: 'vercel',
      name: `Vercel - ${project.name}`,
      integration_type: 'api_key',
      provider_category: 'plugin',
      secret_id: secret.id,
      is_active: true,
      config: {
        project_id: projectId,
        team_id: teamId || null,
        project_name: project.name,
        tracked_domains: [project.link?.production || project.name],
        webhook_url: `${appUrl()}/api/ai-traffic/track`,
        // Nothing reports until the customer deploys the file; the first visit flips it to active.
        status: 'pending'
      }
    })

  if (dbError) {
    await logger.error('Failed to store integration', dbError, { workspace_id: workspaceId })
    await discardSecret()
    return NextResponse.json({
      error: 'Could not save the Vercel connection',
      details: 'Nothing was deployed. Connect again; it replaces the ORCHLY_API_KEY variable set on your project.'
    }, { status: 500 })
  }

  return {
    message: `ORCHLY_API_KEY is set on ${project.name}. Commit the middleware file to your repository to start tracking.`,
    projectName: project.name,
    file: { path: VERCEL_MIDDLEWARE_PATH, contents: generateVercelMiddleware(workspaceId) },
  }
})

export const GET = route({}, async ({ db: admin, workspaceId }) => {

  const { data: connection, error } = await admin
    .from('connections')
    .select('id, name, config, is_active, created_at, updated_at')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'vercel')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
    .single()

  if (error || !connection) {
    return {
      connected: false,
      message: 'No Vercel integration found'
    }
  }

  const config = VercelConfig.parse(connection.config ?? {})
  return {
    connected: true,
    integration: {
      projectName: config.project_name,
      projectId: config.project_id,
      lastSync: config.last_sync_at,
      status: config.last_sync_status || config.status,
      // The file holds no secret, so it can be shown again for a customer who has not added it yet.
      file: { path: VERCEL_MIDDLEWARE_PATH, contents: generateVercelMiddleware(workspaceId) },
    }
  }
})

/** The workspace arrives as { workspaceId } in the body, or as ?workspaceSlug= (the settings drawer). */
export const DELETE = route({}, async ({ db: admin, workspaceId, userId }) => {
  await requireIntegrationEditor(admin, workspaceId, userId)

  const { error: updateError } = await admin
    .from('connections')
    .update({ is_active: false })
    .eq('workspace_id', workspaceId)
    .eq('provider', 'vercel')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')

  if (updateError) throw updateError

  return {
    message: 'Integration disconnected. Please manually delete middleware.ts from your Vercel project.'
  }
})
