/**
 * Auth for the AI-traffic integration routes (cloudflare, vercel, framer, webflow).
 *
 * Those routes act with the service-role client, so the workspace they touch must come from the
 * signed-in user's verified membership, never from a raw id or slug in the request.
 */
import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { RouteError } from '@/lib/route/error'
import { log } from '@/lib/log'
import { resolveWorkspaceById, resolveWorkspaceBySlug } from '@/lib/gsc/dashboard'
import type { Db } from '@/lib/supabase/db'

/** workspace_members_role_check allows exactly these two roles, and both may edit. */
const EDIT_ROLES = ['admin', 'editor']

export interface IntegrationAuth {
  workspaceId: string
  userId: string
  admin: Db
}

/**
 * Authenticate the session, verify membership of the referenced workspace, and for writes
 * verify the member can edit. An id wins over a slug when both are sent.
 *
 * Returns the resolved workspace, or a ready error response to return as is.
 */
export async function authorizeIntegration(
  ref: { id?: string | null; slug?: string | null },
  opts: { write: boolean },
): Promise<IntegrationAuth | NextResponse> {
  if (!ref.id && !ref.slug) {
    return NextResponse.json({ error: 'Missing workspaceId or workspaceSlug' }, { status: 400 })
  }

  const ws = ref.id ? await resolveWorkspaceById(ref.id) : await resolveWorkspaceBySlug(ref.slug ?? null)
  if ('error' in ws) return NextResponse.json({ error: ws.error }, { status: ws.status })

  if (opts.write) {
    const refusal = await editRefusal(ws.admin, ws.workspaceId, ws.userId)
    if (refusal) return NextResponse.json({ error: refusal.message }, { status: refusal.status })
  }

  return { workspaceId: ws.workspaceId, userId: ws.userId, admin: ws.admin }
}

/**
 * For route() handlers that change integrations: the member must be able to edit. Read uncached, so
 * a demotion or removal takes effect on the very next write.
 */
export async function requireIntegrationEditor(db: Db, workspaceId: string, userId: string): Promise<void> {
  const refusal = await editRefusal(db, workspaceId, userId)
  if (refusal) throw refusal
}

async function editRefusal(db: Db, workspaceId: string, userId: string): Promise<RouteError | null> {
  const { data, error } = await db
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    await log.error('AI traffic integration role lookup failed', error, { route: 'ai-traffic/integrations', workspace_id: workspaceId })
    return new RouteError(500, 'Internal server error')
  }
  if (!data || !EDIT_ROLES.includes(data.role)) {
    return new RouteError(403, 'You need edit access to this workspace to change integrations.')
  }
  return null
}

/** A tracking API key: the route's prefix plus 256 bits from the OS CSPRNG. */
export function generateIntegrationApiKey(prefix: string): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`
}
