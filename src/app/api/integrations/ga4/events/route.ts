import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { fetchGA4Events } from '@/lib/ga4/events';
import { getActiveGaToken, gaConnection } from '@/lib/ga4/client';

/**
 * GET /api/integrations/ga4/events?connection_id=&property_id=
 * The events a GA4 property records, for the conversion picker. The connection carries OAuth tokens,
 * so its workspace is the one checked.
 */
export const GET = route({
  row: { table: 'connections', param: 'connection_id' },
  query: z.object({
    connection_id: z.string({ required_error: 'Missing connection_id or property_id' }),
    property_id: z.string({ required_error: 'Missing connection_id or property_id' }),
  }),
}, async ({ query, db, workspaceId }) => {
  const { data: connection } = await db.from('connections').select('*')
    .eq('id', query.connection_id).eq('workspace_id', workspaceId).single();
  if (!connection) throw new RouteError(404, 'Connection not found');

  const ga = gaConnection(connection);
  if (!ga.oauth_data?.access_token && !ga.oauth_data?.refresh_token) throw new RouteError(401, 'No access token found. Please reconnect.');
  // A Google access token lasts an hour and the picker is opened long after connecting, so refresh
  // the way every other GA4 read does instead of sending whatever was stored at consent time.
  const accessToken = await getActiveGaToken(db, ga);
  return { events: await fetchGA4Events(query.property_id, accessToken) };
});
