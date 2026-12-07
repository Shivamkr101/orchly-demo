import { PlusIcon, TrashIcon, EllipsisHorizontalIcon, ArrowPathIcon, UserIcon, UserGroupIcon } from '@heroicons/react/24/outline'
import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";

import { Avatar } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from '@/components/ui/toast'
import { supabase } from '@/lib/supabase';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { useAuthStore } from '@/stores/auth-store';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";

import { capability } from '@/lib/edition/capabilities';
import { useCanAddTeamMember, useSubscriptionLimits } from '@/hooks/useSubscriptionLimits';
import { SettingsView } from './SettingsLayout';
import type { InviteForm, InviteOutcome, TeamMember } from './team/types';
import { EditMemberDialog } from './team/EditMemberDialog';
import { InviteSheet } from './team/InviteSheet';
import { ShareLinksDialog } from './team/ShareLinksDialog';
import { InstanceSignupToggle } from './team/InstanceSignupToggle';
import { isCloud } from '@/lib/edition';

interface TeamSettingsProps {
  workspaceId: string;
}

export const TeamSettings: React.FC<TeamSettingsProps> = ({ workspaceId }) => {
  const [loading, setLoading] = useState(false);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [availableWorkspaces, setAvailableWorkspaces] = useState<{ id: string; name: string }[]>([]);
  const [currentOrganization, setCurrentOrganization] = useState<{ id: string; name: string } | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [editMemberDialogOpen, setEditMemberDialogOpen] = useState(false);
  const [inviteForms, setInviteForms] = useState<InviteForm[]>([
    { name: '', email: '', role: 'member', workspaceAccess: [] }
  ]);
  const [inviteSending, setInviteSending] = useState(false);
  // Invitations that were not emailed (no email set up, or the send failed): their links, to share.
  const [shareLinks, setShareLinks] = useState<InviteOutcome[]>([]);
  const { user } = useAuthStore();
  const { loadMembers } = useWorkspaceStore();
  const canAddTeamMember = useCanAddTeamMember();
  const openUpgrade = capability('openUpgrade');
  const showUpgrade = () => openUpgrade?.({
    title: 'Upgrade required',
    feature: 'Additional team members',
    description: 'Upgrade your plan to invite more people to your workspace.',
  });  const subscriptionLimits = useSubscriptionLimits();
  const confirm = useConfirm();

  // Function to refresh subscription limits after member changes
  const refreshSubscriptionLimits = async () => {
    await subscriptionLimits.refresh();
  };

  useEffect(() => {
    loadAvailableWorkspaces();
  }, [workspaceId]);

  useEffect(() => {
    if (currentOrganization) {
      loadTeamMembers();
    }
  }, [currentOrganization]);

  const loadTeamMembers = async () => {
    try {
      setLoading(true);

      if (!currentOrganization) {
        setMembers([]);
        return;
      }

      // Active and pending members in one query. The foreign key is named explicitly because
      // organization_members reaches profiles twice (member and inviter).
      const { data, error } = await supabase
        .from('organization_members')
        .select(`
          *,
          user:profiles!organization_members_user_id_fkey (*)
        `)
        .eq('organization_id', currentOrganization.id)
        .in('status', ['active', 'pending'])
        .order('created_at', { ascending: false });

      if (error) throw error;

      /*
       * Workspace access for every member at once (one query per member would be N+1 at ~320ms a
       * call), and only for workspaces in THIS organization: filtered by user alone, a person who
       * also belongs to another organization would see its workspaces here, and unchecking one would
       * remove their access over there.
       */
      const { data: accessRows } = await supabase
        .from('workspace_members')
        .select('workspace_id, user_id, role, workspaces!inner(organization_id)')
        .eq('workspaces.organization_id', currentOrganization.id);

      const accessByUser = new Map<string, { workspace_id: string; role: string }[]>();
      for (const row of accessRows ?? []) {
        if (!row.user_id || !row.workspace_id) continue;
        const list = accessByUser.get(row.user_id) || [];
        list.push({ workspace_id: row.workspace_id, role: row.role });
        accessByUser.set(row.user_id, list);
      }

      const membersWithWorkspaces: TeamMember[] = (data ?? []).map((member) => ({
        ...member,
        // The columns are CHECKed to these values; the generated types only know they are text.
        role: member.role === 'admin' ? 'admin' : 'member',
        status: member.status === 'active' || member.status === 'inactive' ? member.status : 'pending',
        created_at: member.created_at ?? '',
        // A pending invite has no workspace_members rows yet; its grant lives on the invitation.
        user_workspaces:
          member.status === 'active' && member.user_id
            ? accessByUser.get(member.user_id) || []
            : (member.workspace_ids ?? []).map((workspace_id) => ({
                workspace_id,
                role: member.role === 'admin' ? 'admin' : 'editor',
              })),
      }));

      setMembers(membersWithWorkspaces);
    } catch (error) {
      toast.error('Error', { description: 'Failed to load team members' });
    } finally {
      setLoading(false);
    }
  };

  const loadAvailableWorkspaces = async () => {
    try {
      const { data: currentWorkspace, error: wsError } = await supabase
        .from('workspaces')
        .select('organization_id, organization:organizations(id, name)')
        .eq('id', workspaceId)
        .single();

      if (wsError) throw wsError;

      const row = currentWorkspace as unknown as { organization_id: string; organization: { id: string; name: string } };
      const org = row.organization;
      setCurrentOrganization(org);

      /*
       * Every workspace in the organization, not only the ones the signed-in admin happens to
       * belong to. Granting access is an organization-level act, and a list derived from the
       * admin's own memberships would hide workspaces they can legitimately assign.
       */
      const { data, error } = await supabase
        .from('workspaces')
        .select('id, name')
        .eq('organization_id', row.organization_id)
        .order('name');

      if (error) throw error;

      setAvailableWorkspaces((data as { id: string; name: string }[]) || []);
    } catch (error) {
      toast.error('Error', { description: 'Failed to load workspaces' });
    }
  };

  const handleSendInvite = async () => {
    if (!currentOrganization || !user) {
      toast.error('Error', { description: 'Organization not found. Please refresh the page.' });
      return;
    }

    const prepared = inviteForms.map((form) => ({
      name: form.name.trim(),
      email: form.email.trim(),
      role: form.role,
      workspaceIds: form.workspaceAccess.map((access) => access.workspace_id),
    }));

    if (prepared.some((invite) => !invite.name || !invite.email || invite.workspaceIds.length === 0)) {
      toast.error('Incomplete invite', { description: 'Every invite needs a name, an email address and at least one workspace' });
      return;
    }

    setInviteSending(true);
    try {
      // The server checks the caller is an admin here and that the seats exist (route.ts).
      const response = await fetch('/api/team/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, invites: prepared }),
      });

      const payload = await response.json();
      const results: InviteOutcome[] = payload.results || [];
      const created = results.filter((r) => r.ok);
      const failed = results.filter((r) => !r.ok);

      if (!results.length) {
        throw new Error(payload.error || 'Could not send invitations');
      }

      const emailed = created.filter((r) => r.emailed);
      if (emailed.length) {
        toast(emailed.length === 1 ? 'Invitation sent' : `${emailed.length} invitations sent`, { description: emailed.map((r) => r.email).join(', ') });
      }
      if (created.length) {
        setInviteModalOpen(false);
        setInviteForms([{ name: '', email: '', role: 'member', workspaceAccess: [] }]);
        setShareLinks(created.filter((r) => !r.emailed && r.inviteUrl));
      }

      if (failed.length) {
        toast.error(failed.length === 1 ? 'Invitation not sent' : `${failed.length} invitations not sent`, { description: failed.map((r) => `${r.email}: ${r.error}`).join(' · ') });
      }

      await loadTeamMembers();
      await loadMembers(workspaceId);
      await refreshSubscriptionLimits();
    } catch (error) {
      toast.error('Error', { description: error instanceof Error ? error.message : 'Could not send invitations' });
    } finally {
      setInviteSending(false);
    }
  };

  /*
   * Role and workspace access go through the server, which applies the same admin rules the
   * policies did and busts the member's cached access so a narrowed grant takes effect at once.
   * The list shows the change straight away and is put back if the server refuses it.
   */
  const handleSaveMemberChanges = async (member: TeamMember) => {
    const previous = members;
    const orgWorkspaceIds = availableWorkspaces.map((w) => w.id);
    const selected = (member.user_workspaces || [])
      .map((w) => w.workspace_id)
      .filter((id) => orgWorkspaceIds.includes(id));
    setMembers((list) => list.map((m) => (m.id === member.id ? { ...m, ...member } : m)));

    try {
      const response = await fetch(`/api/workspaces/${workspaceId}/members/${member.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: member.role, workspaceIds: selected }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Failed to update member');

      toast('Success', { description: 'Member updated successfully' });
      void loadTeamMembers();
      void loadMembers(workspaceId);
      void refreshSubscriptionLimits();
    } catch (error) {
      setMembers(previous);
      toast.error('Error', { description: error instanceof Error ? error.message : 'Failed to update member' });
    }
  };

  const handleResendInvitation = async (member: TeamMember) => {
    if (member.status !== 'pending' || !member.email) {
      toast.error('Error', { description: 'Can only resend invitations for pending members' });
      return;
    }

    try {
      /*
       * The server reuses this row: new token, new expiry, and the workspaces this person was
       * originally given. Sending the workspace list from here would grant whatever the admin
       * can see, quietly widening the invite, and each resend would add a second pending row.
       */
      const response = await fetch('/api/team/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, resendMemberId: member.id }),
      });

      const payload = await response.json();
      const result: InviteOutcome | undefined = (payload.results || [])[0];

      if (!result?.ok) {
        throw new Error(result?.error || payload.error || 'Could not resend the invitation');
      }

      if (result.emailed) toast('Invitation resent', { description: `A fresh link is on its way to ${member.email}` });
      else setShareLinks([result]);

      await loadTeamMembers();
    } catch (error) {
      toast.error('Error', { description: error instanceof Error ? error.message : 'Failed to resend invitation' });
    }
  };

  const handleRemoveMember = async (memberId: string, memberEmail: string) => {
    const member = members.find((m) => m.id === memberId);
    const isPending = member?.status === 'pending';

    const ok = await confirm(
      isPending
        ? { title: `Cancel the invitation for ${memberEmail}?`, action: 'Cancel invitation', cancel: 'Keep' }
        : { title: `Remove ${memberEmail} from this organization?`, action: 'Remove' },
    );
    if (!ok) return;

    // Gone from the list at once; back if the server refuses.
    const previous = members;
    setMembers((list) => list.filter((m) => m.id !== memberId));

    try {
      /*
       * Through the server rather than a table write: it checks the caller is an organization admin
       * (the same rule the policies apply), removes the member's workspace access in this
       * organization with them, and busts their cached access so it ends now rather than minutes
       * later.
       */
      const response = await fetch(`/api/workspaces/${workspaceId}/members/${memberId}`, { method: 'DELETE' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || (isPending ? 'Failed to cancel invitation' : 'Failed to remove member'));
      }

      toast('Success', { description: isPending ? 'Invitation cancelled' : 'Member removed' });
      void loadMembers(workspaceId);
      void refreshSubscriptionLimits();
    } catch (error) {
      setMembers(previous);
      toast.error('Error', { description: error instanceof Error
            ? error.message
            : isPending
              ? 'Failed to cancel invitation'
              : 'Failed to remove member' });
    }
  };

  /** What this person can actually reach, from their workspace grants. */
  const workspaceAccessLabel = (member: TeamMember): string => {
    const ids = (member.user_workspaces || []).map((w) => w.workspace_id);
    if (ids.length === 0) return 'No workspaces';
    if (availableWorkspaces.length > 0 && ids.length === availableWorkspaces.length) return 'All workspaces';
    const names = ids
      .map((id) => availableWorkspaces.find((w) => w.id === id)?.name)
      .filter(Boolean) as string[];
    if (names.length === 0) return `${ids.length} workspace${ids.length === 1 ? '' : 's'}`;
    if (names.length <= 2) return names.join(', ');
    return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
  };

  const isCurrentUser = (memberId: string | null) => {
    return user?.id === memberId;
  };

  const currentUserRole = members.find(m => m.user_id === user?.id)?.role;
  const canManageMembers = currentUserRole === 'admin';

  const addMemberButton = canManageMembers && (
    <Button
      variant="secondary"
      disabled={subscriptionLimits.loading}
      onClick={() => {
        if (!canAddTeamMember) {
          showUpgrade();
          return;
        }
        setInviteModalOpen(true);
      }}
      title={
        subscriptionLimits.loading
          ? 'Loading subscription limits...'
          : !canAddTeamMember
            ? `Team member limit reached (${subscriptionLimits.current.teamMembers}/${subscriptionLimits.limits.maxTeamMembers}). Click to upgrade your plan.`
            : 'Add a new team member'
      }
    >
      <PlusIcon />
      Add member
      {isCloud && !subscriptionLimits.loading && (
        <span className="text-foreground-secondary tabular-nums">
          {subscriptionLimits.current.teamMembers}/{subscriptionLimits.limits.maxTeamMembers}
        </span>
      )}
    </Button>
  );

  return (
    <SettingsView section="team" actions={addMemberButton}>
      <InstanceSignupToggle />
      {/* The header row is chrome for rows: with none, a bare "User / Role / Workspace" strip
          above the notice is furniture for a table that is not there. */}
      {loading || members.length > 0 ? (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>User</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Workspace</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading
            ? Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Skeleton shape="circle" className="size-8" />
                      <div className="flex flex-col gap-1">
                        <Skeleton className="h-4 w-32" />
                        <Skeleton className="h-3 w-48" />
                      </div>
                    </div>
                  </TableCell>
                  <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                  <TableCell />
                </TableRow>
              ))
            : members.map((member) => {
                const pending = member.status === 'pending';
                const displayName = pending
                  ? member.email?.split('@')[0] || member.email
                  : member.user?.full_name || member.user?.email;
                return (
                  <TableRow key={member.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar
                          size="lg"
                          src={pending ? null : member.user?.avatar_url}
                          fallback={(pending ? member.email : member.user?.full_name || member.user?.email || member.email) || 'U'}
                        />
                        <div className="flex min-w-0 flex-col">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-foreground">{displayName}</span>
                            {!pending && member.user_id && isCurrentUser(member.user_id) && <Badge>You</Badge>}
                            {pending && <Badge tone="orange">Pending</Badge>}
                          </div>
                          <span className="text-sm text-foreground-secondary">
                            {pending ? member.email : member.user?.email || ''}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge tone={member.role === 'admin' ? 'purple' : 'gray'}>
                        {member.role === 'admin' ? 'Admin' : 'Member'}
                      </Badge>
                    </TableCell>
                    <TableCell><span className="text-foreground-secondary">{workspaceAccessLabel(member)}</span></TableCell>
                    <TableCell>
                      {canManageMembers && (pending || !isCurrentUser(member.user_id)) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label="Member actions">
                              <EllipsisHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {pending && (
                              <DropdownMenuItem onClick={() => handleResendInvitation(member)}>
                                <ArrowPathIcon />
                                Resend invitation
                              </DropdownMenuItem>
                            )}
                            {/* Pending invites included, so a wrong role or workspace can be corrected before it is accepted */}
                            {!isCurrentUser(member.user_id) && (
                              <>
                                <DropdownMenuItem onClick={() => {
                                  setEditingMember(member);
                                  setEditMemberDialogOpen(true);
                                }}>
                                  <UserIcon />
                                  Edit member
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  destructive
                                  onClick={() => handleRemoveMember(member.id, pending ? (member.email || '') : (member.user?.email || ''))}
                                >
                                  <TrashIcon />
                                  {pending ? 'Cancel invitation' : 'Remove member'}
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
        </TableBody>
      </Table>
      ) : (
        <EmptyState
          variant="section"
          icon={UserGroupIcon}
          title="No team members yet"
          action={canManageMembers ? (
            <Button variant="secondary" size="sm" onClick={() => (canAddTeamMember ? setInviteModalOpen(true) : showUpgrade())}>
              <PlusIcon />
              Add member
            </Button>
          ) : undefined}
        />
      )}

      <InviteSheet
        open={inviteModalOpen}
        onOpenChange={setInviteModalOpen}
        forms={inviteForms}
        onFormsChange={setInviteForms}
        workspaces={availableWorkspaces}
        sending={inviteSending}
        onSend={handleSendInvite}
      />

      <ShareLinksDialog links={shareLinks} onClose={() => setShareLinks([])} />

      <EditMemberDialog
        open={editMemberDialogOpen}
        onOpenChange={setEditMemberDialogOpen}
        member={editingMember}
        onMemberChange={setEditingMember}
        workspaces={availableWorkspaces}
        onSave={handleSaveMemberChanges}
      />

    </SettingsView>
  );
};
