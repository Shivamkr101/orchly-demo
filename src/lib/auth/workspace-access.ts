/**
 * Membership-checked workspace resolution for the agent surfaces: in one cached query, whether the
 * caller is a member, which organization pays, and the slug for links. Never trust a workspace id
 * from a request body without it. Like `resolveByColumn` (lib/gsc/dashboard), but it takes the
 * caller's client (cookie or bearer) and returns the organization and slug too.
 */
import type { Db } from '@/lib/supabase/db'

export interface WorkspaceAccess {
  workspaceId: string;
  organizationId: string;
  slug: string | null;
  role: string | null;
}

export type AccessResult =
  | { ok: true; access: WorkspaceAccess }
  | { ok: false; status: 400 | 403 | 404; error: string };

/**
 * Positive results only, and briefly.
 *
 * A membership grant is safe to hold for a moment; a REVOCATION must take effect promptly, which is
 * why nothing negative is cached and the TTL is short. 60s turns a per-message cost into a
 * per-session one without letting a removed teammate keep a working agent for long.
 */
const TTL_MS = 60_000;
const cache = new Map<string, { access: WorkspaceAccess; expires: number }>();

function cached(key: string): WorkspaceAccess | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.access;
}

/** Drop a user's cached grant (call after a membership change so revocation is immediate). */
export function invalidateWorkspaceAccess(userId: string, workspaceId: string): void {
  cache.delete(`${userId}:${workspaceId}`);
}

/**
 * Verify `userId` is a member of `workspaceId` and return the billing + linking context.
 *
 * `admin` is used for the lookup so the answer does not depend on RLS being written correctly for
 * every table involved: the membership row IS the check, made explicitly, rather than inferred from
 * a query silently returning zero rows. A missing workspace and a workspace the caller cannot see
 * are reported differently here but callers should collapse both to 403 in HTTP responses, so an
 * id probe cannot be used to discover which workspaces exist.
 */
export async function resolveWorkspaceAccess(
  admin: Db,
  userId: string | null | undefined,
  workspaceId: string | null | undefined,
): Promise<AccessResult> {
  if (!workspaceId) return { ok: false, status: 400, error: 'workspaceId required' };
  if (!userId) return { ok: false, status: 403, error: 'Access denied' };

  const key = `${userId}:${workspaceId}`;
  const hit = cached(key);
  if (hit) return { ok: true, access: hit };

  const { data } = await admin
    .from('workspaces')
    .select('id, slug, organization_id, workspace_members(user_id, role)')
    .eq('id', workspaceId)
    .eq('workspace_members.user_id', userId)
    .maybeSingle();

  const row = data as {
    id: string;
    slug: string | null;
    organization_id: string;
    workspace_members: { user_id: string; role: string | null }[];
  } | null;

  if (!row) return { ok: false, status: 404, error: 'Workspace not found' };
  if (!row.workspace_members?.length) return { ok: false, status: 403, error: 'Access denied' };

  const access: WorkspaceAccess = {
    workspaceId: row.id,
    organizationId: row.organization_id,
    slug: row.slug,
    role: row.workspace_members[0]?.role ?? null,
  };
  cache.set(key, { access, expires: Date.now() + TTL_MS });
  return { ok: true, access };
}
