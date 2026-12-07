import { ArrowUpTrayIcon, DocumentDuplicateIcon, CheckIcon } from '@heroicons/react/24/outline'
import React, { useState, useEffect, useRef } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardFooter } from "@/components/ui/card";
import { SettingsField, SettingsView } from "./SettingsLayout";
import { toast } from '@/components/ui/toast'
import { supabase } from '@/lib/supabase';
import { useWorkspaceStore } from '@/stores/workspace-store';

interface WorkspaceSettingsProps {
  workspaceId: string;
}

export const WorkspaceSettings: React.FC<WorkspaceSettingsProps> = ({ workspaceId }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [companyUrl, setCompanyUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { patchWorkspace } = useWorkspaceStore();

  // Load workspace data
  useEffect(() => {
    loadWorkspaceData();
  }, [workspaceId]);

  const loadWorkspaceData = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('workspaces')
        .select('*')
        .eq('id', workspaceId)
        .single();

      if (error) throw error;

      setName(data.name || '');
      setCompanyUrl(data.slug || '');
      setLogoUrl(data.avatar_url || '');
    } catch {
      toast.error('Error', { description: 'Failed to load workspace data' });
    } finally {
      setLoading(false);
    }
  };

  const handleLogoUpload = async (file: File) => {
    try {
      setSaving(true);
      
      // Logos are shown through a public URL, so they belong in the public attachments bucket (the
      // private documents bucket answered those URLs with an error). The workspace's own folder is
      // what the storage policy lets a member write; a unique name means nothing is overwritten.
      const fileExt = file.name.split('.').pop();
      const filePath = `${workspaceId}/workspace-logo-${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('attachments')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false
        });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('attachments')
        .getPublicUrl(filePath);

      // Update workspace with new logo URL
      const { error: updateError } = await supabase
        .from('workspaces')
        .update({ avatar_url: publicUrl })
        .eq('id', workspaceId);

      if (updateError) throw updateError;

      setLogoUrl(publicUrl);
      patchWorkspace(workspaceId, { avatar_url: publicUrl });
      
      toast('Success', { description: 'Logo uploaded successfully' });
    } catch {
      toast.error('Error', { description: 'Failed to upload logo' });
    } finally {
      setSaving(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // File type
      if (!file.type.startsWith('image/')) {
        toast.error('Error', { description: 'Please select an image file' });
        return;
      }

      // File size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        toast.error('Error', { description: 'File size must be less than 5MB' });
        return;
      }

      handleLogoUpload(file);
    }
  };

  const handleSaveSettings = async () => {
    try {
      setSaving(true);
      
      const { error } = await supabase
        .from('workspaces')
        .update({
          name: name.trim(),
          slug: companyUrl.trim(),
        })
        .eq('id', workspaceId)
        .select();

      if (error) throw error;

      // The loaded workspace is patched rather than reloaded: the store merges brand fields onto each
      // workspace, which a raw row would drop. The slug stays as loaded until the next load, since the
      // current URL is built from it.
      patchWorkspace(workspaceId, { name: name.trim() });
      
      toast('Success', { description: 'Workspace settings saved successfully' });
    } catch {
      toast.error('Error', { description: 'Failed to save workspace settings' });
    } finally {
      setSaving(false);
    }
  };

  const copyWorkspaceId = async () => {
    try {
      await navigator.clipboard.writeText(workspaceId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast('Copied', { description: 'Workspace ID copied to clipboard' });
    } catch (error) {
      toast.error('Error', { description: 'Failed to copy workspace ID' });
    }
  };

  if (loading) {
    return (
      <SettingsView section="workspace">
        <div className="flex flex-col gap-4">
          <Card>
            <SettingsField leading={<Skeleton className="size-10 rounded-field" />} label="Logo" description="Square, at least 400px.">
              <Skeleton className="h-9 w-32 rounded-field" />
            </SettingsField>
            <SettingsField label="Name"><Skeleton className="h-9 w-72 rounded-field" /></SettingsField>
            <SettingsField label="URL" description="Appears in this workspace's links."><Skeleton className="h-9 w-72 rounded-field" /></SettingsField>
            <CardFooter className="justify-end"><Skeleton className="h-9 w-32 rounded-field" /></CardFooter>
          </Card>
          <Card>
            <SettingsField label="Workspace ID" description={<Skeleton className="mt-1 h-4 w-72" />}><Skeleton className="h-9 w-20 rounded-field" /></SettingsField>
          </Card>
        </div>
      </SettingsView>
    );
  }

  return (
    <SettingsView section="workspace">
      <div className="flex flex-col gap-4">
        <Card>
          <SettingsField
            leading={<Avatar src={logoUrl} fallback={name || 'W'} size="xl" shape="square" />}
            label="Logo"
            description="Square, at least 400px."
          >
            <Button variant="secondary" onClick={() => fileInputRef.current?.click()} disabled={saving}>
              <ArrowUpTrayIcon />
              {logoUrl ? 'Replace' : 'Upload logo'}
            </Button>
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
          </SettingsField>
          <SettingsField label="Name" htmlFor="workspace-name">
            <Input id="workspace-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Workspace name" className="sm:w-72" />
          </SettingsField>
          <SettingsField label="URL" htmlFor="company-url" description="Appears in this workspace's links.">
            <Input id="company-url" value={companyUrl} onChange={(e) => setCompanyUrl(e.target.value)} placeholder="your-company" className="sm:w-72" />
          </SettingsField>
          <CardFooter className="justify-end">
            <Button onClick={handleSaveSettings} loading={saving} disabled={!name.trim()}>Save changes</Button>
          </CardFooter>
        </Card>

        <Card>
          <SettingsField label="Workspace ID" description={<span className="font-mono">{workspaceId}</span>}>
            <Button variant="secondary" onClick={copyWorkspaceId}>
              {copied ? <CheckIcon /> : <DocumentDuplicateIcon />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </SettingsField>
        </Card>
      </div>
    </SettingsView>
  );
};
