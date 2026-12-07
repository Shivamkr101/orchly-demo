import { z } from 'zod'
import { route, RouteError } from '@/lib/route'
import { invalidateWorkspaceContext } from '@/lib/workspace-context'
import { gaConfig } from '@/lib/ga4/client'
import { toJson } from '@/lib/supabase/db'

/**
 * POST /api/integrations/ga4/conversion-events { workspace_id, property_id, connection_id?, events }
 * Replaces the conversion events chosen for a GA4 property, and records the property on the
 * connection when it has none yet.
 */
export const POST = route({
  body: z.object({
    property_id: z.string({ required_error: 'Missing required fields: workspace_id, property_id, events' }).min(1),
    connection_id: z.string().nullish(),
    events: z.array(z.object({ name: z.string(), displayName: z.string().nullish() }), { required_error: 'Missing required fields: workspace_id, property_id, events' }),
  }),
}, async ({ body, db, workspaceId }) => {
  // A connection id is only honoured when it is this workspace's own (it is read and rewritten below).
  const connection = body.connection_id
    ? (await db.from('connections').select('config').eq('id', body.connection_id).eq('workspace_id', workspaceId).maybeSingle()).data
    : null
  if (body.connection_id && !connection) throw new RouteError(404, 'Connection not found')

  await db.from('ga_property_conversion_events').delete().eq('workspace_id', workspaceId).eq('property_id', body.property_id)
  if (body.events.length) {
    const { error } = await db.from('ga_property_conversion_events').insert(body.events.map((e) => ({
      workspace_id: workspaceId,
      property_id: body.property_id,
      connection_id: body.connection_id || null,
      event_name: e.name,
      event_display_name: e.displayName || e.name,
      is_active: true,
    })))
    if (error) throw error
  }

  const config = connection ? gaConfig(connection.config) : null
  if (body.connection_id && config && !config.property_id) {
    await db.from('connections').update({ config: toJson({ ...config, property_id: body.property_id }) })
      .eq('id', body.connection_id).eq('workspace_id', workspaceId)
    // The GA4 property is part of the cached workspace context.
    await invalidateWorkspaceContext(workspaceId)
  }
  return { message: `Saved ${body.events.length} conversion event(s)` }
})

/** GET /api/integrations/ga4/conversion-events?workspace_id=&property_id=  The saved events for a property. */
export const GET = route({
  query: z.object({ property_id: z.string({ required_error: 'Missing workspace_id or property_id' }) }),
}, async ({ query, db, workspaceId }) => {
  const { data, error } = await db.from('ga_property_conversion_events').select('*')
    .eq('workspace_id', workspaceId).eq('property_id', query.property_id).eq('is_active', true)
  if (error) throw error
  return { events: data ?? [] }
})
