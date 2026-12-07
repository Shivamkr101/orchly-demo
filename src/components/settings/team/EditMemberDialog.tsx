

import { Button } from "@/components/ui/button";

import { Field } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox } from "@/components/ui/combobox";
import { Avatar } from "@/components/ui/avatar";

import { Badge } from "@/components/ui/badge";
import { toast } from '@/components/ui/toast'

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogBody } from "@/components/ui/dialog";

import type { TeamMember } from './types';
interface EditMemberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  member: TeamMember | null;
  onMemberChange: (member: TeamMember | null) => void;
  workspaces: { id: string; name: string }[];
  onSave: (member: TeamMember) => Promise<void>;
}

/** Change a member's role and workspace access; a pending invitation can be corrected before it is accepted. */
export function EditMemberDialog({ open, onOpenChange, member, onMemberChange, workspaces, onSave }: EditMemberDialogProps) {
  const workspaceOptions = workspaces.map((w) => ({ value: w.id, label: w.name }));

  return (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent size="sm">
      <DialogHeader>
        <DialogTitle>Edit member</DialogTitle>
        <DialogDescription>Update member details and permissions.</DialogDescription>
      </DialogHeader>

      {member && (
        <DialogBody className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Avatar
              size="xl"
              src={member.user?.avatar_url}
              fallback={member.user?.full_name || member.user?.email || member.email || 'U'}
            />
            <div className="flex min-w-0 flex-col">
              <span className="text-sm font-medium text-foreground">
                {member.user?.full_name || member.user?.email || member.email}
              </span>
              <span className="text-sm text-foreground-secondary">{member.user?.email || member.email}</span>
            </div>
          </div>

          <Field label="Role" htmlFor="member-role">
            <Select
              value={member.role}
              onValueChange={(value: 'admin' | 'member') => {
                onMemberChange({ ...member, role: value });
              }}
            >
              <SelectTrigger id="member-role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="member">Member</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field
            label="Workspace access"
            error={member.user_workspaces?.length === 0 ? 'Select at least one workspace' : undefined}
            hint={workspaces.length === 0 ? 'No workspaces available' : undefined}
          >
            <Combobox
              multiple
              options={workspaceOptions}
              value={(member.user_workspaces || []).map((uw) => uw.workspace_id)}
              onValueChange={(ids) =>
                onMemberChange({
                  ...member,
                  user_workspaces: ids.map(
                    (id) =>
                      member.user_workspaces?.find((uw) => uw.workspace_id === id) || {
                        workspace_id: id,
                        role: 'admin', // Default role for workspace access
                      },
                  ),
                })
              }
              placeholder="Select workspaces"
            />
          </Field>

          <Field label="Status">
            <Badge tone={member.status === 'active' ? 'green' : 'orange'} className="self-start">
              {member.status === 'active' ? 'Active' : 'Pending'}
            </Badge>
          </Field>

          {member.status === 'pending' && member.expires_at && (
            <Field label="Invitation expires">
              <span className="text-sm text-foreground-secondary">
                {new Date(member.expires_at).toLocaleDateString()}
              </span>
            </Field>
          )}
        </DialogBody>
      )}

      <DialogFooter>
        <Button
          variant="secondary"
          onClick={() => {
            onOpenChange(false);
            onMemberChange(null);
          }}
        >
          Cancel
        </Button>
        <Button
          onClick={async () => {
            if (member) {
              if (!member.user_workspaces || member.user_workspaces.length === 0) {
                toast.error('Validation Error', { description: 'Please select at least one workspace for this member' });
                return;
              }

              await onSave(member);
              onOpenChange(false);
              onMemberChange(null);
            }
          }}
          disabled={!member?.user_workspaces || member.user_workspaces.length === 0}
        >
          Save changes
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  );
}
