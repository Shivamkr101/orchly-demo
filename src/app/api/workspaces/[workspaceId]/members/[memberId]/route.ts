import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { invalidateMembership, invalidateWorkspaceContext } from '@/lib/workspace-context';
import type { Db } from '@/lib/supabase/db';

/**
 * PATCH  /api/workspaces/:workspaceId/members/:memberId   { role, workspaceIds }   change a member's role and access
 * DELETE /api/workspaces/:workspaceId/members/:memberId                             remove a member, or cancel an invite
 *
 * `:workspaceId` is any workspace of the organization the Team page is showing; `:memberId` is the
 * organization_members row (pending invitations have no user yet, so it cannot be a user id).
 *
 * They run on the server, not as browser writes through RLS, so the membership caches are busted at
 * once: a removed member loses read access now, not when the cache runs out. The rules checked are
 * the RLS policies' own, and the writes run on the service role.
 *
 * The rules are the RLS policies' own:
 *   organization_members update/delete  is_user_org_admin(org, caller) and target is not the caller
 *   workspace_members (all)             the caller is an organization admin
 * is_user_org_admin means role 'admin' AND status 'active', which covers both.
 */

type Role = 'admin' | 'member';

interface Target {
  id: string;
  user_id: string | null;
  status: string | null;
  role: Role;
}

interface Authorized {
  db: Db;
  target: Target;
  orgWorkspaceIds: string[];
}

async function authorize(callerId: string, workspaceId: string, memberId: string): Promise<Authorized> {
  const db = getSupabaseAdmin();
  const { data: ws } = await db.from('workspaces').select('organization_id').eq('id', workspaceId).maybeSingle();
  const organizationId = ws?.organization_id;
  if (!organizationId) throw new RouteError(404, 'Not found');

  const [{ data: me }, { data: row }, { data: workspaces }] = await Promise.all([
    db.from('organization_members').select('role, status').eq('organization_id', organizationId).eq('user_id', callerId).maybeSingle(),
    db.from('organization_members').select('id, user_id, status, role').eq('organization_id', organizationId).eq('id', memberId).maybeSingle(),
    db.from('workspaces').select('id').eq('organization_id', organizationId),
  ]);
  if (me?.role !== 'admin' || me.status !== 'active') throw new RouteError(403, 'Only organization admins can manage team members');
  if (!row) throw new RouteError(404, 'Not found');
  // The policies never let an admin edit or remove their own row; same answer here.
  if (row.user_id === callerId) throw new RouteError(403, 'You cannot change your own membership');

  return { db, target: { ...row, role: row.role as Role }, orgWorkspaceIds: (workspaces ?? []).map((w) => w.id) };
}

/** A removed or re-scoped member's cached access goes now, not when the cache runs out. */
async function bustCaches(userId: string | null, workspaceIds: string[]) {
  await Promise.all([
    invalidateMembership(userId),
    ...[...new Set(workspaceIds)].map((w) => invalidateWorkspaceContext(w)),
  ]);
}

const params = z.object({ workspaceId: z.string(), memberId: z.string() });

/* Changing who can see what: checked against a live session, not only a signed token. */
export const DELETE = route({ access: 'user', strict: true, params }, async ({ params: { workspaceId, memberId }, userId }) => {
  const { db, target, orgWorkspaceIds } = await authorize(userId, workspaceId, memberId);

  // A pending invitation has no access to take away: it is marked inactive.
  if (target.status === 'pending') {
    const { error } = await db.from('organization_members').update({ status: 'inactive', updated_at: new Date().toISOString() }).eq('id', target.id);
    if (error) throw error;
    return { ok: true, cancelled: true };
  }

  // Their workspace access goes with them, scoped to this organization's workspaces only.
  let removedFrom: string[] = [];
  if (target.user_id && orgWorkspaceIds.length) {
    const { data, error } = await db.from('workspace_members').delete()
      .eq('user_id', target.user_id).in('workspace_id', orgWorkspaceIds).select('workspace_id');
    if (error) throw error;
    removedFrom = (data ?? []).flatMap((r) => (r.workspace_id ? [r.workspace_id] : []));
  }
  const { error } = await db.from('organization_members').delete().eq('id', target.id);
  if (error) throw error;

  await bustCaches(target.user_id, removedFrom);
  return { ok: true };
});

export const PATCH = route({
  access: 'user',
  strict: true,
  params,
  body: z.object({
    role: z.enum(['admin', 'member'], { errorMap: () => ({ message: 'role must be admin or member.' }) }),
    workspaceIds: z.array(z.string(), { required_error: 'workspaceIds is required.' }),
  }),
}, async ({ params: { workspaceId, memberId }, body: { role, workspaceIds }, userId }) => {
  const { db, target, orgWorkspaceIds } = await authorize(userId, workspaceId, memberId);

  // Never touch access in another organization.
  const selected = [...new Set(workspaceIds)].filter((w) => orgWorkspaceIds.includes(w));
  // workspace_members.role is CHECKed against ('admin','editor'), so an org member maps to editor.
  const workspaceRole = role === 'admin' ? 'admin' : 'editor';

  const { error: orgError } = await db.from('organization_members')
    .update({ role, workspace_ids: selected, updated_at: new Date().toISOString() }).eq('id', target.id);
  if (orgError) throw orgError;

  // A pending invite has no workspace_members rows yet: the grant above IS the change, and
  // accept_user_invitation applies it when they join.
  const memberUserId = target.user_id;
  if (target.status !== 'active' || !memberUserId) return { ok: true };

  const { data: current, error: readError } = await db.from('workspace_members')
    .select('id, workspace_id').eq('user_id', memberUserId).in('workspace_id', orgWorkspaceIds);
  if (readError) throw readError;

  const rows = (current ?? []).flatMap((r) => (r.workspace_id ? [{ id: r.id, workspace_id: r.workspace_id }] : []));
  const currentIds = rows.map((r) => r.workspace_id);
  const toRemove = rows.filter((r) => !selected.includes(r.workspace_id));
  const toAdd = selected.filter((w) => !currentIds.includes(w));
  const kept = selected.filter((w) => currentIds.includes(w));

  const writes = await Promise.all([
    toRemove.length ? db.from('workspace_members').delete().in('id', toRemove.map((r) => r.id)) : null,
    toAdd.length ? db.from('workspace_members').insert(toAdd.map((w) => ({ workspace_id: w, user_id: memberUserId, role: workspaceRole }))) : null,
    // Keep the workspace role in step with the organization role they were just given.
    kept.length ? db.from('workspace_members').update({ role: workspaceRole }).eq('user_id', memberUserId).in('workspace_id', kept) : null,
  ]);
  const failed = writes.find((w) => w?.error)?.error;
  if (failed) throw failed;

  await bustCaches(memberUserId, [...toRemove.map((r) => r.workspace_id), ...toAdd, ...kept]);
  return { ok: true };
});
