/**
 * The Cloudflare API calls the AI-traffic Worker setup makes, with the customer's own API token. The
 * token is used for the request and never stored.
 */
import { log } from '@/lib/log'
import { errorMessage } from '@/lib/errors'
import { routePattern, workerRouteIds } from './cloudflare-routes'

const logger = log.child({ route: 'ai-traffic/integrations/cloudflare' })

const API = 'https://api.cloudflare.com/client/v4'

function cf(apiToken: string, path: string, init: RequestInit = {}, contentType = 'application/json'): Promise<Response> {
  return fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': contentType },
  })
}

interface CfEnvelope<T> {
  success?: boolean
  result?: T
  errors?: { code?: number; message?: string }[]
  result_info?: { total_pages?: number }
}

export interface CloudflareZone {
  zoneId: string
  accountId: string
  domain: string
  accountName: string
  status: string
}

/** Every zone the token can see. Throws CloudflareTokenError with a message fit for the user. */
export async function listZones(apiToken: string): Promise<CloudflareZone[]> {
  const zones: CloudflareZone[] = []
  // An agency token can see far more than one page of 50.
  for (let page = 1; ; page++) {
    const res = await cf(apiToken, `/zones?per_page=50&page=${page}`)
    const body = (await res.json().catch(() => null)) as CfEnvelope<
      { id: string; name: string; status?: string; account?: { id?: string; name?: string } }[]
    > | null

    if (!res.ok || !body?.success) {
      const first = body?.errors?.[0]
      // 6003 and 9109 are Cloudflare's "bad or insufficient token" codes; anything else passes through.
      throw new CloudflareTokenError(
        res.status === 403 || first?.code === 6003 || first?.code === 9109
          ? 'That token was rejected. Create one with the "Edit Cloudflare Workers" template and make sure it includes Zone → Read.'
          : first?.message || `Cloudflare returned ${res.status}.`,
      )
    }

    for (const z of body.result ?? []) {
      zones.push({
        zoneId: z.id,
        accountId: z.account?.id ?? '',
        domain: z.name,
        accountName: z.account?.name ?? '',
        status: z.status ?? 'unknown',
      })
    }
    if (!body.result_info || page >= (body.result_info.total_pages ?? 1)) return zones
  }
}

export class CloudflareTokenError extends Error {}

/** The token can read this zone. */
export async function validateCredentials(apiToken: string, zoneId: string): Promise<{ valid: boolean; error?: string }> {
  try {
    const response = await cf(apiToken, `/zones/${zoneId}`)
    if (!response.ok) return { valid: false, error: `Invalid credentials: ${response.status} ${response.statusText}` }
    const data = (await response.json()) as CfEnvelope<unknown>
    return data.success ? { valid: true } : { valid: false, error: 'Cloudflare API returned error' }
  } catch (error) {
    return { valid: false, error: errorMessage(error) }
  }
}

/**
 * Upload the Worker, then set its variables. WORKSPACE_ID goes in as plain_text; API_KEY is the
 * customer's ingestion credential, so it goes through the secrets endpoint, since a plain_text
 * binding is readable by anyone with dashboard access to the Worker. The plain bindings are written
 * first so that write cannot replace the secret. When the variables cannot be set, the deploy still
 * succeeds and the user sets them by hand.
 */
export async function deployWorker(config: {
  apiToken: string
  accountId: string
  workerName: string
  workspaceId: string
  integrationApiKey: string
  script: string
}): Promise<{ success: boolean; error?: string; envVarsSet?: boolean }> {
  const { apiToken, accountId, workerName, workspaceId, integrationApiKey, script } = config
  const scriptPath = `/accounts/${accountId}/workers/scripts/${workerName}`
  try {
    const deployResponse = await cf(apiToken, scriptPath, { method: 'PUT', body: script }, 'application/javascript')
    if (!deployResponse.ok) {
      return { success: false, error: `Failed to deploy worker: ${await deployResponse.text()}` }
    }

    let envVarsSet = false
    try {
      const bindingsResponse = await cf(apiToken, `${scriptPath}/bindings`, {
        method: 'PUT',
        body: JSON.stringify({ bindings: [{ type: 'plain_text', name: 'WORKSPACE_ID', text: workspaceId }] }),
      })
      const secretResponse = await cf(apiToken, `${scriptPath}/secrets`, {
        method: 'PUT',
        body: JSON.stringify({ name: 'API_KEY', text: integrationApiKey, type: 'secret_text' }),
      })
      if (bindingsResponse.ok && secretResponse.ok) {
        envVarsSet = true
      } else {
        const failed = !bindingsResponse.ok ? bindingsResponse : secretResponse
        logger.warn('Worker variables not set; the user sets them by hand', {
          workspace_id: workspaceId,
          status: failed.status,
          detail: (await failed.text()).slice(0, 300),
        })
      }
    } catch (error) {
      logger.warn('Worker variables not set; the user sets them by hand', { workspace_id: workspaceId, err: errorMessage(error) })
    }

    return { success: true, envVarsSet }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

/** Route `${domain}/*` on the zone to the Worker. */
export async function createWorkerRoute(apiToken: string, zoneId: string, domain: string, workerName: string): Promise<void> {
  await cf(apiToken, `/zones/${zoneId}/workers/routes`, {
    method: 'POST',
    body: JSON.stringify({ pattern: routePattern(domain), script: workerName }),
  })
}

/** Remove the Worker's routes for these domains from the zone. Throws when Cloudflare refuses. */
export async function deleteWorkerRoutes(apiToken: string, zoneId: string, domains: string[], workerName: string): Promise<void> {
  if (!domains.length) return
  const routesResponse = await cf(apiToken, `/zones/${zoneId}/workers/routes`)
  if (!routesResponse.ok) throw new Error(`Cloudflare listed routes with ${routesResponse.status}`)
  for (const id of workerRouteIds(await routesResponse.json(), workerName, domains)) {
    const res = await cf(apiToken, `/zones/${zoneId}/workers/routes/${id}`, { method: 'DELETE' })
    if (!res.ok) throw new Error(`Cloudflare deleted a route with ${res.status}`)
  }
}

/** Delete the Worker. Already gone counts as done; any other refusal throws. */
export async function deleteWorkerScript(apiToken: string, accountId: string, workerName: string): Promise<void> {
  const res = await cf(apiToken, `/accounts/${accountId}/workers/scripts/${workerName}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) throw new Error(`Cloudflare deleted the Worker with ${res.status}`)
}
