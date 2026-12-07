// In-app API key management (browser session auth, NOT public-API keys). Org admins create keys for
// their organization; the full secret is returned ONCE on create and never stored in plaintext.
// RLS on api_keys enforces "member can read / admin can write" — we resolve the org from the workspace.
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { generateApiKey } from '@/lib/api/keys';
import { isValidScope } from '@/lib/api/scopes';
import type { Db } from '@/lib/supabase/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Resolve the org for a workspace the user can see (RLS limits this to their workspaces). */
async function orgForWorkspace(db: Db, workspaceId: string): Promise<string> {
  const { data } = await db.from('workspaces').select('organization_id').eq('id', workspaceId).maybeSingle();
  if (!data?.organization_id) throw new RouteError(403, 'Forbidden');
  return data.organization_id;
}

const workspaceId = z.string({ required_error: 'workspace_id is required' }).min(1, 'workspace_id is required');

/** GET /api/api-keys?workspace_id=…  The organization's keys (safe fields only) and its workspaces. */
export const GET = route({
  access: 'user', strict: true, query: z.object({ workspace_id: workspaceId }),
}, async ({ query, db }) => {
  const orgId = await orgForWorkspace(db, query.workspace_id);
  const [{ data, error }, { data: workspaces }] = await Promise.all([
    db.from('api_keys')
      .select('id, name, key_prefix, scopes, workspace_ids, last_used_at, expires_at, revoked_at, created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    // For the "scope to workspaces" multi-select in the create dialog.
    db.from('workspaces').select('id, name').eq('organization_id', orgId).order('name'),
  ]);
  if (error) throw error;
  return { keys: data ?? [], workspaces: workspaces ?? [] };
});

/**
 * POST /api/api-keys { workspace_id, scope_workspace_ids?, name, scopes?, expires_at? }  -> { key, secret }
 * The organization is the current workspace's; the key covers the whole organization (null) or the
 * chosen workspaces. The secret is returned exactly once.
 */
export const POST = route({
  access: 'user',
  strict: true,
  status: 201,
  body: z.object({
    workspace_id: workspaceId,
    scope_workspace_ids: z.array(z.string()).optional().catch(undefined),
    name: z.string({ required_error: 'name is required' }).trim().min(1, 'name is required'),
    scopes: z.array(z.string()).optional().catch(undefined),
    expires_at: z.string().nullish(),
  }),
}, async ({ body, db, userId }) => {
  if (body.name.length > 100) throw new RouteError(422, 'Keep the name under 100 characters.');
  if (body.expires_at && !(Date.parse(body.expires_at) > Date.now())) throw new RouteError(422, 'expires_at must be a date in the future.');
  const scopes = body.scopes?.length ? body.scopes : ['analytics:read'];
  const invalid = scopes.filter((s) => !isValidScope(s));
  if (invalid.length) throw new RouteError(422, `Invalid scopes: ${invalid.join(', ')}`);

  const orgId = await orgForWorkspace(db, body.workspace_id);
  let workspaceIds: string[] | null = null;
  if (body.scope_workspace_ids?.length) {
    const ids = [...new Set(body.scope_workspace_ids)];
    const { data: owned } = await db.from('workspaces').select('id').eq('organization_id', orgId).in('id', ids);
    const ownedIds = new Set((owned ?? []).map((w) => w.id));
    if (ids.some((id) => !ownedIds.has(id))) throw new RouteError(422, 'One or more selected workspaces are not in this organization.');
    workspaceIds = ids;
  }

  const { secret, prefix, hash } = generateApiKey('live');
  // Row-level security's with-check admits org admins only.
  const { data, error } = await db
    .from('api_keys')
    .insert({
      organization_id: orgId,
      workspace_ids: workspaceIds,
      name: body.name,
      key_prefix: prefix,
      key_hash: hash,
      scopes,
      expires_at: body.expires_at ? new Date(body.expires_at).toISOString() : null,
      created_by: userId,
    })
    .select('id, name, key_prefix, scopes, workspace_ids, expires_at, created_at')
    .single();
  if (error) {
    // The 50-live-keys cap is a trigger (api_keys_limit): say it plainly.
    if (/at most 50 active API keys/i.test(error.message)) throw new RouteError(409, error.message);
    if (/row-level security|permission/i.test(error.message)) throw new RouteError(403, 'Only organization admins can create API keys.');
    throw error;
  }
  return { key: data, secret };
});
