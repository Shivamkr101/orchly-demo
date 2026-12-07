/**
 * Team invitations. The caller must be an ACTIVE ADMIN of the organization owning `workspaceId`,
 * every requested workspace must belong to it, and the plan needs a free seat counting outstanding
 * invitations. One pending row per address per organization, updated on resend. Every invitation
 * returns its link; with RESEND_API_KEY it is also emailed, and a failed email does not undo it.
 */
import { publicEnv } from '@/lib/public-env';
import { isCloud } from '@/lib/edition';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { getResend } from '@/lib/resend';
import { invitationEmail } from '@/lib/team/invite-email';
import type { Db } from '@/lib/supabase/db';

const FROM = 'Orchly.ai <hello@updates.orchly.ai>';
const INVITE_TTL_DAYS = 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Role = 'admin' | 'member';

interface InviteInput {
  name?: string;
  email: string;
  role: Role;
  workspaceIds: string[];
}

interface InviteResult {
  email: string;
  ok: boolean;
  status: 'sent' | 'resent' | 'failed';
  /**
   * The invitation page, to copy and share. It carries only our invitation token: the invitee
   * signs in or signs up there, so the link never signs anyone in by itself.
   */
  inviteUrl?: string;
  /** Whether an email went out. False without a Resend key, or when sending failed. */
  emailed?: boolean;
  error?: string;
}

function appOrigin(request: NextRequest): string {
  const configured = publicEnv().appUrl?.replace(/\/$/, '');
  if (configured) return configured;
  return request.nextUrl.origin;
}

/**
 * A one-time link that signs the recipient in and lands them on the accept page.
 *
 * `invite` creates the account; it fails for an address that already has one, which is how we learn
 * to send a magic link instead. Both return `hashed_token`, which the accept page redeems with
 * verifyOtp, giving a link straight to the app rather than a bounce through Supabase's verify
 * endpoint, whose redirect shape (hash tokens vs ?code=) varies with the flow the client was built for.
 */
async function generateAcceptLink(
  supabase: Db,
  email: string,
  redirectTo: string,
  metadata: Record<string, unknown>,
): Promise<{ url: string } | { error: string }> {
  const invite = await supabase.auth.admin.generateLink({
    type: 'invite',
    email,
    options: { redirectTo, data: metadata },
  });

  const exists =
    invite.error &&
    ((invite.error as { code?: string }).code === 'email_exists' ||
      /already.*(registered|exists)/i.test(invite.error.message));

  const link = exists
    ? await supabase.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo } })
    : invite;

  if (link.error) return { error: link.error.message };

  const props = link.data?.properties as { hashed_token?: string; action_link?: string } | undefined;
  const type = exists ? 'magiclink' : 'invite';

  if (props?.hashed_token) {
    return { url: `${redirectTo}&token_hash=${encodeURIComponent(props.hashed_token)}&type=${type}` };
  }
  if (props?.action_link) return { url: props.action_link };
  return { error: 'Supabase returned no sign-in link' };
}

/* Issues sign-in links, so the session is checked with the auth server, not only its signature. */
export const POST = route({
  access: 'user',
  strict: true,
  body: z.object({
    workspaceId: z.string({ required_error: 'workspaceId required' }).min(1, 'workspaceId required'),
    invites: z.array(z.custom<InviteInput>((v) => !!v && typeof v === 'object')).optional().catch(undefined),
    resendMemberId: z.string().optional(),
  }),
}, async ({ req: request, body, userId }) => {
  const { workspaceId, resendMemberId } = body;
  const db = getSupabaseAdmin();

  // The caller must be an active admin of the organization owning this workspace
  const { data: workspace } = await db
    .from('workspaces')
    .select('id, organization_id, organizations(id, name)')
    .eq('id', workspaceId)
    .maybeSingle();

  const organizationId = (workspace as { organization_id?: string } | null)?.organization_id;
  if (!organizationId) throw new RouteError(403, 'Access denied');

  const organizationName =
    ((workspace as { organizations?: { name?: string } | null } | null)?.organizations?.name) || 'your organization';

  const { data: membership } = await db
    .from('organization_members')
    .select('role, status')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .maybeSingle();

  const me = membership as { role?: string; status?: string } | null;
  if (!me || me.status !== 'active' || me.role !== 'admin') {
    throw new RouteError(403, 'Only organization admins can invite team members');
  }

  // Resend rides the same path as a fresh invite: same row, new token, original workspace grant.
  let invites: InviteInput[];
  let resendRowId: string | null = null;

  if (resendMemberId) {
    const { data: row } = await db
      .from('organization_members')
      .select('id, email, role, workspace_ids, invited_user_name, status')
      .eq('id', resendMemberId)
      .eq('organization_id', organizationId)
      .maybeSingle();

    const pending = row as
      | { id: string; email: string | null; role: Role; workspace_ids: string[] | null; invited_user_name: string | null; status: string }
      | null;

    if (!pending || pending.status !== 'pending' || !pending.email) {
      throw new RouteError(400, 'That invitation is no longer pending');
    }

    resendRowId = pending.id;
    invites = [{
      name: pending.invited_user_name || undefined,
      email: pending.email,
      role: pending.role,
      workspaceIds: pending.workspace_ids ?? [],
    }];
  } else {
    invites = body.invites ?? [];
    if (invites.length === 0) throw new RouteError(400, 'No invitations supplied');
  }

  // Validate against this organization's workspaces
  const { data: orgWorkspaces } = await db
    .from('workspaces')
    .select('id, name')
    .eq('organization_id', organizationId);

  const workspaceNames = new Map<string, string>(
    ((orgWorkspaces as { id: string; name: string }[] | null) ?? []).map((w) => [w.id, w.name]),
  );

  const results: InviteResult[] = [];
  const valid: InviteInput[] = [];

  for (const invite of invites) {
    const email = (invite?.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      results.push({ email: invite?.email ?? '', ok: false, status: 'failed', error: 'That is not a valid email address' });
      continue;
    }
    if (invite.role !== 'admin' && invite.role !== 'member') {
      results.push({ email, ok: false, status: 'failed', error: 'Role must be admin or member' });
      continue;
    }
    const ids = Array.isArray(invite.workspaceIds) ? invite.workspaceIds.filter((id) => workspaceNames.has(id)) : [];
    if (ids.length === 0) {
      results.push({ email, ok: false, status: 'failed', error: 'Pick at least one workspace in this organization' });
      continue;
    }
    valid.push({ name: invite.name?.trim() || undefined, email, role: invite.role, workspaceIds: ids });
  }

  if (valid.length === 0) return NextResponse.json({ results, sent: 0, failed: results.length }, { status: 400 });

  // Existing people: already a member, or already invited
  const emails = valid.map((v) => v.email);

  const { data: profileRows } = await db.from('profiles').select('id, email').in('email', emails);
  const profileByEmail = new Map<string, string>(
    ((profileRows as { id: string; email: string | null }[] | null) ?? [])
      .filter((p) => p.email)
      .map((p) => [p.email!.toLowerCase(), p.id]),
  );

  const { data: existingRows } = await db
    .from('organization_members')
    .select('id, user_id, email, status')
    .eq('organization_id', organizationId)
    .in('status', ['active', 'pending']);

  const members = (existingRows as { id: string; user_id: string | null; email: string | null; status: string }[] | null) ?? [];
  const activeUserIds = new Set(members.filter((m) => m.status === 'active' && m.user_id).map((m) => m.user_id!));
  const pendingByEmail = new Map<string, string>(
    members.filter((m) => m.status === 'pending' && m.email).map((m) => [m.email!.toLowerCase(), m.id]),
  );

  // Seats. Only invitations that create a new row consume one
  const { data: subRows } = await db.rpc('get_organization_subscription_data', { p_organization_id: organizationId });
  const sub = (Array.isArray(subRows) ? subRows[0] : subRows) as
    | { plan_max_team_members?: number; current_team_members_count?: number }
    | null;
  // Seats are an Orchly Cloud plan limit; a self-hosted install invites as many people as it likes.
  const seatLimit = isCloud ? Number(sub?.plan_max_team_members ?? 1) : Infinity;
  const seatsUsed = Number(sub?.current_team_members_count ?? 0);

  const invitedBy = await inviterName(db, userId);
  let seatsClaimed = 0;

  for (const invite of valid) {
    const alreadyMember = profileByEmail.has(invite.email) && activeUserIds.has(profileByEmail.get(invite.email)!);
    if (alreadyMember) {
      results.push({ email: invite.email, ok: false, status: 'failed', error: 'Already a member of this organization' });
      continue;
    }

    const existingPendingId = resendRowId ?? pendingByEmail.get(invite.email) ?? null;

    if (!existingPendingId && seatsUsed + seatsClaimed >= seatLimit) {
      results.push({
        email: invite.email,
        ok: false,
        status: 'failed',
        error: `Your plan includes ${seatLimit} seat${seatLimit === 1 ? '' : 's'} and they are all taken. Upgrade to invite more.`,
      });
      continue;
    }

    const invitationToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const row = {
      organization_id: organizationId,
      email: invite.email,
      invited_user_name: invite.name ?? null,
      role: invite.role,
      status: 'pending' as const,
      invitation_token: invitationToken,
      expires_at: expiresAt,
      invited_by_name: invitedBy,
      invited_by_user_id: userId,
      invited_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      workspace_ids: invite.workspaceIds,
      user_id: null as string | null,
    };

    // Resend and re-invite update the existing row in place: new token, new expiry, new grant.
    // organization_id and user_id are left as they are, so the row keeps its identity.
    let rowId = existingPendingId;
    if (rowId) {
      const { user_id, organization_id, ...update } = row;
      void user_id;
      void organization_id;
      const { error } = await db.from('organization_members').update(update).eq('id', rowId);
      if (error) {
        results.push({ email: invite.email, ok: false, status: 'failed', error: 'Could not update the invitation' });
        continue;
      }
    } else {
      const { data: inserted, error } = await db.from('organization_members').insert(row).select('id').single();
      if (error || !inserted) {
        results.push({ email: invite.email, ok: false, status: 'failed', error: 'Could not create the invitation' });
        continue;
      }
      rowId = (inserted as { id: string }).id;
      seatsClaimed += 1;
    }

    const redirectTo = `${appOrigin(request)}/accept-invitation?token=${encodeURIComponent(invitationToken)}`;
    const status = existingPendingId ? 'resent' : 'sent';
    // Without email the admin shares the link themselves; the invitation is ready either way.
    if (!process.env.RESEND_API_KEY) {
      results.push({ email: invite.email, ok: true, status, inviteUrl: redirectTo, emailed: false });
      continue;
    }

    const link = await generateAcceptLink(db, invite.email, redirectTo, {
      invitation_token: invitationToken,
      organization_id: organizationId,
      organization_name: organizationName,
      invited_by: row.invited_by_name,
      role: invite.role,
      is_new_user: true,
    });

    let emailError: string | null = null;
    if ('error' in link) {
      emailError = link.error;
    } else {
      const { subject, html } = invitationEmail({
        inviterName: row.invited_by_name,
        organizationName,
        inviteeName: invite.name,
        role: invite.role,
        workspaceNames: invite.workspaceIds.map((id) => workspaceNames.get(id) || 'a workspace'),
        acceptUrl: link.url,
        expiresInDays: INVITE_TTL_DAYS,
      });
      try {
        const { error } = await getResend().emails.send({ from: FROM, to: invite.email, subject, html });
        if (error) emailError = error.message;
      } catch (err) {
        emailError = err instanceof Error ? err.message : 'unknown error';
      }
    }

    // The admin always gets the link, so a failed email never leaves an invitation nobody heard of.
    results.push({
      email: invite.email, ok: true, status, inviteUrl: redirectTo, emailed: !emailError,
      ...(emailError ? { error: `The email could not be sent (${emailError}). Share the link instead.` } : {}),
    });
  }

  const sent = results.filter((r) => r.ok).length;
  return NextResponse.json({ results, sent, failed: results.length - sent }, { status: sent > 0 ? 200 : 400 });
});

async function inviterName(db: Db, userId: string): Promise<string> {
  const { data } = await db.from('profiles').select('full_name, email').eq('id', userId).maybeSingle();
  const profile = data as { full_name: string | null; email: string | null } | null;
  return profile?.full_name || profile?.email || 'A teammate';
}
