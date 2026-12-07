import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { workspaceConnection } from '@/lib/integrations/workspace-connection';

export const dynamic = 'force-dynamic';

const WEBFLOW_API = 'https://api.webflow.com/v2';

/** A Webflow site or collection, by whichever of its name fields the API version sends. */
const Named = z.object({
  id: z.string(), displayName: z.string().nullish(), name: z.string().nullish(), siteName: z.string().nullish(), slug: z.string().nullish(),
});

/** Webflow lists come wrapped ({ sites: [...] }) or bare, depending on the API version. */
function listOf(res: unknown, key: 'sites' | 'collections'): z.infer<typeof Named>[] {
  const wrapped = res && typeof res === 'object' && !Array.isArray(res) ? (res as Record<string, unknown>)[key] : res;
  return z.array(Named).catch([]).parse(wrapped);
}

/**
 * POST /api/integrations/webflow  { action: 'list_sites' | 'list_collections', workspaceId, connectionId, siteId? }
 *   -> { data: [{ id, name }] }
 *
 * The publish drawer's Webflow pickers. The Webflow token stays on the server.
 */
export const POST = route({
  body: z.object({
    action: z.enum(['list_sites', 'list_collections']),
    connectionId: z.string({ required_error: 'Missing required fields' }),
    siteId: z.string().optional(),
  }),
}, async ({ body, db, workspaceId }) => {
  if (body.action === 'list_collections' && !body.siteId) throw new RouteError(400, 'siteId is required');
  const connection = await workspaceConnection(db, workspaceId, body.connectionId, 'webflow');
  const token = connection.oauth_data?.access_token;
  if (typeof token !== 'string' || !token) throw new RouteError(400, 'Missing Webflow access token');

  const get = async (path: string): Promise<unknown> => {
    const res = await fetch(`${WEBFLOW_API}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new RouteError(502, `Webflow answered ${res.status}`);
    return res.json();
  };

  if (body.action === 'list_sites') {
    const sites = listOf(await get('/sites'), 'sites');
    return { data: sites.map((s) => ({ id: s.id, name: s.displayName || s.name || s.siteName || s.slug })) };
  }
  const collections = listOf(await get(`/sites/${encodeURIComponent(body.siteId ?? '')}/collections`), 'collections');
  return { data: collections.map((c) => ({ id: c.id, name: c.displayName || c.name || c.slug })) };
});
