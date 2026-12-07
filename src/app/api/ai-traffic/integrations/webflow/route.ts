/**
 * DELETE /api/ai-traffic/integrations/webflow?workspaceSlug=
 *
 * Disconnects a Webflow tracking connection made before Webflow sites moved to Google Analytics.
 * New Webflow sites connect through GA4, so this route only removes the old kind.
 */
import { route } from '@/lib/route'
import { requireIntegrationEditor } from '@/lib/ai-traffic/integration-auth'

export const DELETE = route({}, async ({ db, workspaceId, userId }) => {
  await requireIntegrationEditor(db, workspaceId, userId)
  const { error } = await db
    .from('connections')
    .update({ is_active: false })
    .eq('workspace_id', workspaceId)
    .eq('provider', 'webflow')
    .eq('integration_type', 'api_key')
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
  if (error) throw error
})
