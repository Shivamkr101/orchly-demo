'use client';

import React from 'react';
import IntegrationsSettings from './IntegrationsSettings';
import { ApiKeysSettings } from './ApiKeysSettings';
import { WorkspaceSettings } from './WorkspaceSettings';
import { TeamSettings } from './TeamSettings';
import { InstallSettings } from './InstallSettings';
import { createRegistry } from '@/lib/edition/registry';
import { TwoFactorSettings } from './TwoFactorSettings';
import { SettingsField, SettingsView } from './SettingsLayout';
import type { SettingsSectionId } from './nav';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardFooter } from '@/components/ui/card';
import { useAuthStore } from '@/stores/auth-store';
import { supabase } from '@/lib/supabase';
import { useIsAppOwner } from '@/hooks/useIsAppOwner';
import { useSignOut } from '@/hooks/useSignOut';
import { useRouter } from 'next/navigation';
import { toast } from '@/components/ui/toast'
import posthog from 'posthog-js'

const PersonalInfoSettings: React.FC = () => {
  const { user } = useAuthStore();
  const [name, setName] = React.useState(user?.user_metadata?.full_name || '');
  const [saving, setSaving] = React.useState(false);

  const handleSave = async () => {
    if (!user) return;

    setSaving(true);
    try {
      // Update user metadata in Supabase Auth
      const { error: authError } = await supabase.auth.updateUser({
        data: { full_name: name }
      });

      if (authError) throw authError;

      // Also update the profiles table if it exists
      const { error: profileError } = await supabase
        .from('profiles')
        .update({ full_name: name })
        .eq('id', user.id);

      // Don't throw error if profiles table doesn't exist or no row found
      if (profileError && !profileError.message.includes('does not exist') && !profileError.message.includes('0 rows')) {
        posthog.captureException(profileError, { source: 'settings-profile' });
      }

      toast('Success', { description: 'Profile updated successfully!' });
    } catch {
      toast.error('Error', { description: 'Failed to update profile. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  const changed = name.trim() !== (user?.user_metadata?.full_name || '');

  return (
    <SettingsView section="profile">
      <Card>
        <SettingsField label="Name" htmlFor="name" description="How you appear to your team.">
          <Input id="name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" className="sm:w-72" />
        </SettingsField>
        <SettingsField label="Email" description="Used to sign in.">
          <span className="text-sm text-foreground">{user?.email}</span>
        </SettingsField>
        <CardFooter className="justify-end">
          <Button onClick={handleSave} loading={saving} disabled={!changed || !name.trim()}>Save changes</Button>
        </CardFooter>
      </Card>
      <TwoFactorSettings />
      <SessionSettings />
    </SettingsView>
  );
};

/**
 * Signing out, and the admin dashboard for app owners. The sidebar's account menu (the gear in its
 * footer) offers both too; Profile is where someone also looks for their own session.
 */
const SessionSettings: React.FC = () => {
  const { isAppOwner } = useIsAppOwner();
  const handleSignOut = useSignOut();
  const router = useRouter();

  return (
    <Card>
      {isAppOwner && (
        <SettingsField label="Admin dashboard" description="Manage every workspace on the platform.">
          <Button variant="secondary" onClick={() => router.push('/admin')}>Open</Button>
        </SettingsField>
      )}
      <SettingsField label="Sign out" description="Sign out of Orchly on this device.">
        <Button variant="destructive-secondary" onClick={() => void handleSignOut()}>Sign out</Button>
      </SettingsField>
    </Card>
  );
};

type SectionPage = React.ComponentType<{ workspaceId: string }>;

const SECTIONS: Record<string, SectionPage> = {
  integrations: ({ workspaceId }) => <IntegrationsSettings workspaceId={workspaceId} />,
  profile: () => <PersonalInfoSettings />,
  workspace: ({ workspaceId }) => <WorkspaceSettings workspaceId={workspaceId} />,
  team: ({ workspaceId }) => <TeamSettings workspaceId={workspaceId} />,
  'api-keys': ({ workspaceId }) => <ApiKeysSettings workspaceId={workspaceId} />,
  install: () => <InstallSettings />,
};

/** Pages for the paid settings sections, registered from ee/client.ts as [id, page]. */
export const settingsPages = createRegistry<readonly [string, SectionPage]>();

/** One settings section's page; the settings shell draws the nav around it. */
export const SettingsPage: React.FC<{ workspaceId: string; section: SettingsSectionId }> = ({ workspaceId, section }) => {
  const Section = SECTIONS[section] ?? settingsPages.list().find(([id]) => id === section)?.[1];
  return Section ? <Section workspaceId={workspaceId} /> : null;
};
