import { z } from 'zod'
import { route, RouteError } from '@/lib/route'
import { requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth'
import { sealOAuthData } from '@/lib/crypto/connection-secrets'
import { toJson } from '@/lib/supabase/db'

const WEBFLOW_API = 'https://api.webflow.com/v2'

/**
 * POST /api/integrations/webflow/token  { workspaceId, token }
 *
 * Connect Webflow with a Site API token the customer generates in Webflow (Site settings →
 * Apps & integrations → API access). This works for every Webflow user today, unlike OAuth,
 * which Webflow only offers outside our own workspace once the app is approved on the
 * Marketplace. The token needs CMS read and write (publishing, and fixes on CMS items), Pages
 * read and write (SEO fixes on static pages) and Sites read (finding the site); nothing else is
 * used. Custom code is not checked: Webflow refuses site tokens on the custom code endpoints
 * whatever their scopes, so asking for it rejected every token.
 *
 * The token is stored where the OAuth token goes (oauth_data.access_token), so every Webflow
 * reader (publisher, CMS pickers, page fixes) works with either kind of connection unchanged.
 */
export const POST = route({
  body: z.object({ token: z.string().catch('').transform((t) => t.trim()) }),
}, async ({ body: { token }, db, workspaceId, userId }) => {
  if (!token) throw new RouteError(400, 'Paste a Webflow API token.')
  await requireIntegrationEditor(db, workspaceId, userId)

  const call = (path: string) =>
    fetch(`${WEBFLOW_API}${path}`, {
      headers: { Authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    })

  const sitesRes = await call('/sites')
  if (sitesRes.status === 401) {
    throw new RouteError(400, 'Webflow rejected this token. Check it was copied in full, or generate a new one.')
  }
  if (sitesRes.status === 403) {
    throw new RouteError(400, 'This token cannot read sites. Regenerate it with Sites set to Read-only.')
  }
  if (!sitesRes.ok) {
    throw new RouteError(502, `Webflow returned ${sitesRes.status}. Try again in a minute.`)
  }
  const site = ((await sitesRes.json())?.sites ?? [])[0]
  if (!site?.id) {
    throw new RouteError(400, 'This token is not linked to any site. Generate it from the site you want to connect.')
  }

  // Everything we do with Webflow starts from the CMS, so without CMS read the connection is useless.
  const cmsRes = await call(`/sites/${site.id}/collections`)
  if (cmsRes.status === 403) {
    throw new RouteError(400, 'This token cannot read the CMS. Regenerate it with CMS set to Read and write.')
  }

  // Write checks that cannot change anything: each writes to an id that does not exist. A token
  // without the permission is refused with 403; one with it gets 404. Without these a token with
  // too little access connects fine and the first publish or fix fails later, far from here.
  const writeRefused = async (path: string, method: string, body: unknown) =>
    (await fetch(`${WEBFLOW_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })).status === 403
  const missing = '000000000000000000000000'

  const collectionId = cmsRes.ok ? ((await cmsRes.json())?.collections ?? [])[0]?.id : null
  const [cmsWrite, pagesRead, pagesWrite] = await Promise.all([
    collectionId ? writeRefused(`/collections/${collectionId}/items/${missing}`, 'PATCH', { fieldData: {} }) : false,
    call(`/sites/${site.id}/pages?limit=1`).then((r) => r.status === 403),
    writeRefused(`/pages/${missing}`, 'PUT', { seo: {} }),
  ])
  const lacking = [
    cmsWrite && 'CMS',
    (pagesRead || pagesWrite) && 'Pages',
  ].filter(Boolean) as string[]
  if (lacking.length) {
    throw new RouteError(400, `This token is missing write access to ${lacking.join(', ')}. Regenerate it with ${lacking.join(', ')} set to Read and write.`)
  }

  const siteName = site.displayName || site.shortName || site.id
  const { data, error } = await db
    .from('connections')
    .upsert(
      {
        workspace_id: workspaceId,
        provider: 'webflow',
        name: `Webflow - ${siteName}`,
        integration_type: 'api_key',
        provider_category: 'cms',
        is_active: true,
        config: { auth: 'site_token', site_id: site.id, site_name: siteName },
        oauth_data: toJson(sealOAuthData({ access_token: token, token_type: 'site_token', issued_at: Date.now() })),
      },
      { onConflict: 'provider,workspace_id,owner_key' },
    )
    .select('id')
    .single()

  if (error) throw error
  return { id: data.id, siteName }
})
