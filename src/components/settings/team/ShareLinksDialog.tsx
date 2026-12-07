

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";

import { toast } from '@/components/ui/toast'

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogBody } from "@/components/ui/dialog";

import type { InviteOutcome } from './types';
/** Links for invitations that were not emailed (no email set up, or the send failed), to share by hand. */
export function ShareLinksDialog({ links, onClose }: { links: InviteOutcome[]; onClose: () => void }) {
  return (
  <Dialog open={links.length > 0} onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent size="sm">
      <DialogHeader>
        <DialogTitle>{links.length === 1 ? 'Share the invitation link' : 'Share the invitation links'}</DialogTitle>
        <DialogDescription>
          Send each person their link. They sign in or create an account with the invited address to join.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {links.map((link) => (
          <Field key={link.email} label={link.email} hint={link.error}>
            <div className="flex gap-2">
              <Input readOnly value={link.inviteUrl ?? ''} onFocus={(e) => e.currentTarget.select()} />
              <Button
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard.writeText(link.inviteUrl ?? '');
                  toast('Link copied', { description: link.email });
                }}
              >
                Copy
              </Button>
            </div>
          </Field>
        ))}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  );
}
