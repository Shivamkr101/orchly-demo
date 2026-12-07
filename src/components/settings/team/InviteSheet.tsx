import { PlusIcon, EnvelopeIcon, TrashIcon } from '@heroicons/react/24/outline'

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox } from "@/components/ui/combobox";

import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, SheetBody } from "@/components/ui/sheet";

import type { InviteForm } from './types';
interface InviteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  forms: InviteForm[];
  onFormsChange: (forms: InviteForm[]) => void;
  workspaces: { id: string; name: string }[];
  sending: boolean;
  onSend: () => void;
}

/** The invite form: one row per person, each with a role and the workspaces they may open. */
export function InviteSheet({ open, onOpenChange, forms, onFormsChange, workspaces, sending, onSend }: InviteSheetProps) {
  const workspaceOptions = workspaces.map((w) => ({ value: w.id, label: w.name }));
  const updateInvite = (idx: number, patch: Partial<InviteForm>) =>
    onFormsChange(forms.map((form, i) => (i === idx ? { ...form, ...patch } : form)));

  return (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent size="lg">
      <SheetHeader>
        <SheetTitle>Invite team members</SheetTitle>
        <SheetDescription>Each person needs a name, an email address and at least one workspace.</SheetDescription>
      </SheetHeader>
      <SheetBody className="flex flex-col gap-3">
        {forms.map((inviteForm, idx) => (
          <div key={idx} className="grid grid-cols-[1fr_1fr_8rem_1fr_2rem] items-end gap-3">
            <Field label={idx === 0 ? 'Full name' : undefined}>
              <Input
                value={inviteForm.name}
                onChange={(e) => updateInvite(idx, { name: e.target.value })}
                placeholder="Full name"
              />
            </Field>
            <Field label={idx === 0 ? 'Email address' : undefined}>
              <Input
                type="email"
                value={inviteForm.email}
                onChange={(e) => updateInvite(idx, { email: e.target.value })}
                placeholder="name@company.com"
              />
            </Field>
            <Field label={idx === 0 ? 'Role' : undefined}>
              <Select value={inviteForm.role} onValueChange={(value) => updateInvite(idx, { role: value as 'admin' | 'member' })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin</SelectItem>
                  <SelectItem value="member">Member</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={idx === 0 ? 'Workspace access' : undefined}>
              <Combobox
                multiple
                options={workspaceOptions}
                value={inviteForm.workspaceAccess.map((w) => w.workspace_id)}
                onValueChange={(ids) =>
                  updateInvite(idx, {
                    workspaceAccess: ids.map((id) => ({
                      workspace_id: id,
                      workspace_name: workspaces.find((w) => w.id === id)?.name || '',
                    })),
                  })
                }
                placeholder="Select workspaces"
              />
            </Field>
            {forms.length > 1 ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove"
                onClick={() => onFormsChange(forms.filter((_, i) => i !== idx))}
              >
                <TrashIcon />
              </Button>
            ) : (
              <span />
            )}
          </div>
        ))}
        <Button
          variant="dashed"
          onClick={() => onFormsChange([...forms, { name: '', email: '', role: 'member', workspaceAccess: [] }])}
          className="self-start"
        >
          <PlusIcon />
          Add another person
        </Button>
      </SheetBody>
      <SheetFooter>
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button onClick={onSend} disabled={sending}>
          <EnvelopeIcon />
          {sending ? 'Sending...' : 'Send invites'}
        </Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
  );
}
