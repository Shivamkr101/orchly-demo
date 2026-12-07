import React, { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/lib/supabase';
import { createWorkspaceAsAdmin } from '@/lib/workspace/create';
import { generateWorkspaceSlug } from '@/utils/workspace-utils';
import { errorMessage } from '@/lib/errors';
import type { Tables } from '@/types/database';
import posthog from 'posthog-js';

interface AddWorkspaceDialogProps {
  user: { id: string };
  onComplete: (workspace: Tables<'workspaces'>) => void;
  onClose: () => void;
}

export const AddWorkspaceDialog: React.FC<AddWorkspaceDialogProps> = ({ user, onComplete, onClose }) => {
  const [workspaceName, setWorkspaceName] = useState('');
  const [companyUrl, setCompanyUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      if (!workspaceName.trim()) {
        setError('Workspace name is required');
        return;
      }

      // Get the user's organization
      const { data: orgMembership, error: orgError } = await supabase
        .from('organization_members')
        .select('organization_id')
        .eq('user_id', user.id)
        .single();

      if (orgError || !orgMembership?.organization_id) {
        setError('Could not find your organization. Please contact support.');
        return;
      }

      const workspaceResult = await createWorkspaceAsAdmin({
        name: workspaceName,
        slug: generateWorkspaceSlug(workspaceName),
        organizationId: orgMembership.organization_id,
        userId: user.id,
      });

      // Populate brand profile so AI Visibility "Your Brand" tab is pre-filled,
      // matching the onboarding flow. Non-fatal if it fails: the user can still edit it later.
      try {
        const trimmedUrl = companyUrl.trim();
        if (workspaceName.trim() || trimmedUrl) {
          await fetch(`/api/workspaces/${workspaceResult.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              primary_brand_name: workspaceName.trim(),
              primary_brand_domain: trimmedUrl || null,
            }),
          });
        }
      } catch (brandErr) {
        posthog.captureException(brandErr, { source: 'add-workspace-brand-profile' });
      }

      onComplete(workspaceResult);
    } catch (err) {
      setError(errorMessage(err, 'Something went wrong'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent size="sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Add workspace</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="contents">
          <DialogBody className="flex flex-col gap-4">
            {error && (
              <Alert tone="danger">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field label="Workspace name" htmlFor="workspaceName">
              <Input
                id="workspaceName"
                placeholder="Enter workspace name"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                required
                disabled={loading}
              />
            </Field>
            <Field label="Company URL" htmlFor="companyUrl" optional>
              <Input
                id="companyUrl"
                placeholder="https://your-company.com"
                value={companyUrl}
                onChange={(e) => setCompanyUrl(e.target.value)}
                disabled={loading}
              />
            </Field>
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? 'Creating...' : 'Create workspace'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
