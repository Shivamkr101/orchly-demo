import { z } from 'zod'
import { route, RouteError } from '@/lib/route'
import { getActiveGaToken, gaConnection } from '@/lib/ga4/client'
import { log } from '@/lib/log'
import { errorMessage } from '@/lib/errors'

/**
 * Machine-readable failure reasons. The UI keys off `code` to tell the user what to actually
 * do. A blanket "failed" message looks the same as a transient network blip and leaves users
 * staring at an empty dropdown.
 */
type FailCode =
  | 'reconnect_required'   // no refresh token, or the grant was revoked
  | 'scope_missing'        // token predates analytics.readonly being granted
  | 'api_disabled'         // Analytics Admin API not enabled on the Cloud project
  | 'upstream_error'

function fail(code: FailCode, error: string, status: number): never {
  throw new RouteError(status, error, code)
}

/**
 * GET /api/integrations/ga4/properties?connection_id=...
 * Lists the GA4 properties this connection can read, so the user can pick one.
 */
export const GET = route({
  row: { table: 'connections', param: 'connection_id' },
  query: z.object({ connection_id: z.string({ required_error: 'Missing connection_id' }) }),
}, async ({ query, db, workspaceId }) => {
  const { data: connection } = await db.from('connections').select('id, workspace_id, config, oauth_data')
    .eq('id', query.connection_id).eq('workspace_id', workspaceId).single()
  if (!connection) throw new RouteError(404, 'Connection not found')

  const ga = gaConnection(connection)
  const oauthData = ga.oauth_data
  if (!oauthData.access_token && !oauthData.refresh_token) {
    fail('reconnect_required', 'This connection has no stored credentials. Reconnect Google Analytics.', 401)
  }
  // Access tokens live one hour. Without a refresh token a connection is permanently dead the
  // moment it expires, and no amount of retrying will revive it.
  if (!oauthData.refresh_token) {
    fail('reconnect_required', 'This connection is missing a refresh token and has expired. Reconnect Google Analytics.', 401)
  }

  let accessToken: string
  try {
    accessToken = await getActiveGaToken(db, ga)
  } catch (err) {
    const msg = String(errorMessage(err) ?? err)
    // invalid_grant means the user revoked access or changed their password.
    if (msg.includes('invalid_grant') || msg.includes('No refresh token')) {
      fail('reconnect_required', 'Google rejected the saved credentials. Reconnect Google Analytics.', 401)
    }
    fail('upstream_error', msg.slice(0, 300), 502)
  }

  // accountSummaries, NOT properties.list: the Admin API's properties.list REQUIRES a `filter`
  // (e.g. parent:accounts/123) and returns 400 without one, which is why this endpoint returned
  // "Failed to load properties" for every user. accountSummaries needs no filter and returns
  // every account with its properties in one call.
  const properties: Array<{ propertyId: string; propertyName: string; accountName?: string }> = []
  let pageToken: string | undefined

  try {
    do {
      const url = new URL('https://analyticsadmin.googleapis.com/v1beta/accountSummaries')
      url.searchParams.set('pageSize', '200')
      if (pageToken) url.searchParams.set('pageToken', pageToken)

      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      })

      if (!res.ok) {
        const body = await res.text().catch(() => '')
        if (res.status === 401) {
          fail('reconnect_required', 'Google rejected the access token. Reconnect Google Analytics.', 401)
        }
        if (res.status === 403) {
          if (body.includes('SERVICE_DISABLED') || body.includes('has not been used in project')) {
            fail('api_disabled', 'The Google Analytics Admin API is not enabled for this project.', 403)
          }
          // Token was granted before analytics.readonly was added to the consent screen.
          fail('scope_missing', 'This connection was authorised without permission to read Analytics. Reconnect to grant it.', 403)
        }
        fail('upstream_error', `Google Analytics Admin API ${res.status}: ${body.slice(0, 300)}`, 502)
      }

      const data = await res.json()
      for (const account of data.accountSummaries ?? []) {
        for (const p of account.propertySummaries ?? []) {
          properties.push({
            propertyId: String(p.property ?? '').replace('properties/', ''),
            propertyName: p.displayName || p.property,
            accountName: account.displayName,
          })
        }
      }
      pageToken = data.nextPageToken
    } while (pageToken)
  } catch (err) {
    if (err instanceof RouteError) throw err
    void log.error('accountSummaries failed', err)
    fail('upstream_error', String(errorMessage(err) ?? err).slice(0, 300), 502)
  }

  // An empty list is a valid answer, not an error: this Google account genuinely owns no GA4
  // properties. The UI says so rather than showing a spinner or a generic failure.
  return { properties }
})
