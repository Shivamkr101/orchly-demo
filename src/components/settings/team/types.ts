/** The Team page's rows and forms, as /api/team/invitations and the members query return them. */

/** One invitation as /api/team/invitations reports it. */
export interface InviteOutcome {
  email: string;
  ok: boolean;
  inviteUrl?: string;
  emailed?: boolean;
  error?: string;
}

export interface TeamMember {
  id: string;
  organization_id: string | null;
  user_id: string | null;
  role: 'admin' | 'member';
  status: 'pending' | 'active' | 'inactive';
  email: string | null;
  invitation_token?: string | null;
  workspace_ids?: string[] | null;
  expires_at?: string | null;
  invited_by_name?: string | null;
  invited_at?: string | null;
  accepted_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  user?: {
    id: string;
    email: string;
    full_name: string | null;
    avatar_url: string | null;
  } | null;
  user_workspaces?: {
    workspace_id: string;
    role: string;
  }[];
}

interface WorkspaceAccess {
  workspace_id: string;
  workspace_name: string;
}

export interface InviteForm {
  name: string;
  email: string;
  role: 'admin' | 'member';
  workspaceAccess: WorkspaceAccess[];
}
