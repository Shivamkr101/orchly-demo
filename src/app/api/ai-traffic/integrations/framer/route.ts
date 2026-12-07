/**
 * DELETE /api/ai-traffic/integrations/framer?workspaceSlug=
 *
 * Disconnects a Framer tracking connection made before Framer sites moved to Google Analytics.
 * New Framer sites connect through GA4, so this route only removes the old kind.
 */
import { route, RouteError } from '@/lib/route'
import { requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth'

export const DELETE = route({}, async ({ db, workspaceId, userId }) => {
  await requireIntegrationEditor(db, workspaceId, userId)
  const { data: existing } = await db
    .from('connections')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'framer')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
    .maybeSingle()
  if (!existing) throw new RouteError(404, 'Integration not found')

  const { error } = await db
    .from('connections')
    .update({ is_active: false })
    .eq('id', existing.id)
    .eq('workspace_id', workspaceId)
  if (error) throw error
})
