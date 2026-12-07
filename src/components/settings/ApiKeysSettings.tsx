'use client';
import { BookOpenIcon, CodeBracketIcon, TrashIcon, PlusIcon, ShieldExclamationIcon } from '@heroicons/react/24/outline'

import React, { useCallback, useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { BrandHero, PromptChip } from '@/components/ui/brand-hero';
import { CodeBlock, CopyButton } from '@/components/ui/code-block';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { CardLoader } from '@/components/ui/loading';
import { SegmentedControl } from '@/components/ui/segmented';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';
import { SettingsSection, SettingsView } from './SettingsLayout';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CheckboxField } from '@/components/ui/checkbox';
import { Combobox } from '@/components/ui/combobox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DialogBody,
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast'
import { API_SCOPES, SCOPE_LABELS, type ApiScope } from '@/lib/api/scopes';
import { isCloud } from '@/lib/edition';
import { publicEnv } from '@/lib/public-env';

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  workspace_ids: string[] | null; // null/empty = all workspaces in the org
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface WorkspaceOption { id: string; name: string }

const EXPIRY_PRESETS: Record<string, number | null> = {
  Never: null,
  '30 days': 30,
  '90 days': 90,
  '1 year': 365,
};

/*
 * Access levels a person picks from, instead of six scope names. The checkboxes below the picker
 * still allow any combination; a key whose scopes match no level shows as Custom.
 */
const ACCESS_LEVELS: { value: string; label: string; scopes: ApiScope[]; hint: string }[] = [
  { value: 'read', label: 'Read only', scopes: ['analytics:read', 'content:read', 'tasks:read'], hint: 'Reads analytics, content and the board. Changes nothing.' },
  { value: 'write', label: 'Read and write', scopes: ['analytics:read', 'content:read', 'content:write', 'tasks:read', 'tasks:write'], hint: 'Also changes prompts, competitors, Brand Brain and the board, and starts agents.' },
  { value: 'all', label: 'Everything', scopes: [...API_SCOPES], hint: 'Also spends credits on research: keywords, backlinks, SERPs, content briefs.' },
];

const sameScopes = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((s) => b.includes(s));
const accessOf = (scopes: readonly string[]) => ACCESS_LEVELS.find((l) => sameScopes(l.scopes, scopes));

const fmt = (d: string | null) =>
  d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never';

export const ApiKeysSettings: React.FC<{ workspaceId?: string }> = ({ workspaceId }) => {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [loading, setLoading] = useState(true);

  // create dialog state
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiScope[]>(ACCESS_LEVELS[0].scopes);
  const [scopeWorkspaces, setScopeWorkspaces] = useState<string[]>([]); // [] = all workspaces in the org
  const [expiry, setExpiry] = useState<keyof typeof EXPIRY_PRESETS>('Never');
  const [creating, setCreating] = useState(false);
  const [newSecret, setNewSecret] = useState<string | null>(null);

  const confirm = useConfirm();

  // The public API and MCP base. Orchly Cloud serves them on its api subdomain (api.orchly.ai/mcp);
  // a self-hosted install and local dev serve them under the app itself (<origin>/api/mcp).
  // NEXT_PUBLIC_API_BASE_URL overrides it (a self-hosted install with its own API host).
  const isLocal = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)/.test(window.location.hostname);
  const apiBase = publicEnv().apiBaseUrl?.replace(/\/$/, '')
    || (isCloud && !isLocal ? 'https://api.orchly.ai' : `${typeof window !== 'undefined' ? window.location.origin : ''}/api`);
  const mcpUrl = `${apiBase}/mcp`;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/api-keys?workspace_id=${workspaceId}`);
      const json = await res.json();
      if (res.ok) { setKeys(json.keys ?? []); setWorkspaces(json.workspaces ?? []); }
      else toast.error('Error', { description: json.error ?? 'Failed to load keys' });
    } finally {
      setLoading(false);
    }
  }, [workspaceId, toast]);

  useEffect(() => { void load(); }, [load]);

  const resetForm = () => {
    setName(''); setScopes(ACCESS_LEVELS[0].scopes); setScopeWorkspaces([]); setExpiry('Never');
    setNewSecret(null);
  };

  const workspaceName = (id: string) => workspaces.find((w) => w.id === id)?.name || 'workspace';
  const scopeLabel = (k: ApiKeyRow) =>
    !k.workspace_ids || k.workspace_ids.length === 0
      ? 'All workspaces'
      : k.workspace_ids.length === 1
        ? workspaceName(k.workspace_ids[0])
        : `${k.workspace_ids.length} workspaces`;

  const toggleScope = (s: ApiScope) =>
    setScopes((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));

  const create = async () => {
    if (!workspaceId || !name.trim() || scopes.length === 0) return;
    setCreating(true);
    try {
      const days = EXPIRY_PRESETS[expiry];
      const expires_at = days ? new Date(Date.now() + days * 86400_000).toISOString() : undefined;
      const res = await fetch('/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          scope_workspace_ids: scopeWorkspaces,
          name: name.trim(), scopes, expires_at,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error('Error', { description: json.error ?? 'Failed to create key' });
        return;
      }
      setNewSecret(json.secret);
      void load();
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id: string) => {
    const res = await fetch(`/api/api-keys/${id}`, { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (res.ok) { toast('Revoked', { description: 'API key revoked.' }); void load(); }
    else toast.error('Error', { description: json.error ?? 'Failed to revoke' });
  };

  const confirmRevoke = async (id: string) => {
    const ok = await confirm({
      title: 'Revoke this API key?',
      description: 'Any integration using it will immediately stop working. This cannot be undone.',
      action: 'Revoke',
    });
    if (ok) await revoke(id);
  };

  const openCreate = () => { resetForm(); setOpen(true); };
  const activeKeys = keys.filter((k) => !k.revoked_at).length;

  return (
    <SettingsView section="api-keys">
      <BrandHero>
        <PromptChip icon="/provider-logos/anthropic.png" label="Claude">How is our AI visibility trending this month?</PromptChip>
        <PromptChip icon="/provider-logos/openai.png" label="ChatGPT" quiet>Which pages lost clicks last week?</PromptChip>
      </BrandHero>

      <McpSection mcpUrl={mcpUrl} hasKeys={activeKeys > 0} onCreateKey={openCreate} />

      <SettingsSection
        title="API keys"
        description="For scripts, Zapier and data tools. Send a key as a Bearer token."
        actions={
          <>
            <GuideLink href={`${HELP}/api/`} />
            <Button variant="ghost" asChild>
              <a href={`${apiBase}/v1/openapi.json`} target="_blank" rel="noopener noreferrer">
                <CodeBracketIcon /> API reference
              </a>
            </Button>
            {keys.length > 0 && (
              <Button variant="secondary" onClick={openCreate}>
                <PlusIcon /> Create key
              </Button>
            )}
          </>
        }
      >
        <Card>
          {loading ? (
            <CardLoader lines={2} />
          ) : keys.length === 0 ? (
            <EmptyState
              variant="section"
              title="No keys yet"
              action={<Button variant="secondary" onClick={openCreate}><PlusIcon /> Create key</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Access</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Last used</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.map((k) => {
                  const revoked = !!k.revoked_at;
                  return (
                    <TableRow key={k.id} className={cn(revoked && 'opacity-50')}>
                      <TableCell className="max-w-56">
                        <span className="block truncate" title={k.name}>{k.name}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-foreground-secondary" title={k.scopes.join(', ')}>
                        {accessOf(k.scopes)?.label ?? 'Custom'} · {scopeLabel(k)}
                      </TableCell>
                      <TableCell>
                        <code className="font-mono text-xs text-foreground-secondary">{k.key_prefix}…</code>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-foreground-secondary">{fmt(k.created_at)}</TableCell>
                      <TableCell className="whitespace-nowrap text-foreground-secondary">
                        {k.last_used_at ? fmt(k.last_used_at) : 'Never'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-foreground-secondary">
                        {revoked ? <Badge tone="red">Revoked</Badge> : k.expires_at ? fmt(k.expires_at) : 'Never'}
                      </TableCell>
                      <TableCell className="w-12 text-right">
                        {!revoked && (
                          <Button variant="ghost" size="icon-sm" aria-label={`Revoke ${k.name}`} onClick={() => void confirmRevoke(k.id)}>
                            <TrashIcon />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </SettingsSection>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) resetForm(); }}>
        <DialogContent>
          {newSecret ? (
            <>
              <DialogHeader>
                <DialogTitle>Copy your API key</DialogTitle>
              </DialogHeader>
              <DialogBody className="flex flex-col gap-3">
                <Alert tone="warning">
                  <ShieldExclamationIcon />
                  <AlertDescription>This is shown only once. Store it securely.</AlertDescription>
                </Alert>
                <Input readOnly value={newSecret} className="font-mono" trailing={<CopyButton value={newSecret} label="Copy" />} />
              </DialogBody>
              <DialogFooter>
                <Button onClick={() => { setOpen(false); resetForm(); }}>Done</Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Create API key</DialogTitle>
                <DialogDescription>Scoped to your organization; you choose what it can access.</DialogDescription>
              </DialogHeader>
              <DialogBody className="flex flex-col gap-4">
                <Field label="Name" htmlFor="key-name">
                  <Input id="key-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Zapier production" />
                </Field>
                <Field label="Access" hint={accessOf(scopes)?.hint ?? 'A custom set of scopes.'}>
                  <SegmentedControl
                    value={accessOf(scopes)?.value ?? 'custom'}
                    onChange={(v) => { const level = ACCESS_LEVELS.find((l) => l.value === v); if (level) setScopes(level.scopes); }}
                    options={[
                      ...ACCESS_LEVELS.map((l) => ({ value: l.value, label: l.label })),
                      ...(accessOf(scopes) ? [] : [{ value: 'custom', label: 'Custom' }]),
                    ]}
                    className="self-start"
                  />
                </Field>
                <Field label="Scopes">
                  <div className="flex flex-col gap-3">
                    {API_SCOPES.map((s) => (
                      <CheckboxField
                        key={s}
                        checked={scopes.includes(s)}
                        onCheckedChange={() => toggleScope(s)}
                        label={<span className="font-mono text-xs">{s}</span>}
                        description={SCOPE_LABELS[s]}
                      />
                    ))}
                  </div>
                </Field>
                <Field
                  label="Workspaces"
                  hint={scopeWorkspaces.length === 0
                    ? 'Leave empty to grant access to every workspace in the organization.'
                    : `This key can only access the ${scopeWorkspaces.length} selected workspace${scopeWorkspaces.length > 1 ? 's' : ''}.`}
                >
                  <Combobox multiple
                    options={workspaces.map((w) => ({ label: w.name, value: w.id }))}
                    value={scopeWorkspaces}
                    onValueChange={setScopeWorkspaces}
                    placeholder="All workspaces (organization-wide)"
                  />
                </Field>
                <Field label="Expiry">
                  <SegmentedControl
                    value={expiry}
                    onChange={(v) => setExpiry(v)}
                    options={Object.keys(EXPIRY_PRESETS).map((p) => ({ value: p, label: p }))}
                    className="self-start"
                  />
                </Field>
              </DialogBody>
              <DialogFooter>
                <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
                <Button onClick={create} disabled={creating || !name.trim() || scopes.length === 0}>
                  {creating ? 'Creating…' : 'Create key'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </SettingsView>
  );
};

const HELP = 'https://orchly.ai/help';

function GuideLink({ href }: { href: string }) {
  return (
    <Button variant="ghost" asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        <BookOpenIcon /> Guide
      </a>
    </Button>
  );
}

// MCP section
type McpClient = 'claude' | 'chatgpt' | 'claude-code' | 'cursor';

/* Clients that sign in with Orchly (OAuth) versus ones that take an API key in their config. */
const OAUTH_STEPS: Record<'claude' | 'chatgpt', string[]> = {
  claude: ['In Claude, open Settings, then Connectors, then Add custom connector.', 'Paste the server URL and sign in with Orchly. Claude can then use every workspace you belong to, and asks you before any change.'],
  chatgpt: ['In ChatGPT, open Settings, then Connectors, then add a custom connector.', 'Paste the server URL, choose OAuth and sign in with Orchly. ChatGPT can then use every workspace you belong to.'],
};

const McpSection: React.FC<{ mcpUrl: string; hasKeys: boolean; onCreateKey: () => void }> = ({ mcpUrl, hasKeys, onCreateKey }) => {
  const [client, setClient] = useState<McpClient>('claude');
  const claudeCodeCmd = `claude mcp add --transport http orchly ${mcpUrl} \\\n  --header "Authorization: Bearer YOUR_KEY"`;
  const cursorJson = `{
  "mcpServers": {
    "orchly": {
      "url": "${mcpUrl}",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}`;
  const keyNote = (
    <p className="text-sm text-foreground-secondary">
      The connection gets the key&apos;s access. Replace YOUR_KEY with an API key
      {hasKeys ? '.' : <>{' ('}<Button variant="link" onClick={onCreateKey}>create one</Button>{').'}</>}
    </p>
  );

  return (
    <SettingsSection
      title="MCP server"
      description="Use Orchly's data and actions from Claude, ChatGPT or Cursor."
      actions={<GuideLink href={`${HELP}/mcp/`} />}
    >
      <Card padding="md" className="flex flex-col gap-5">
        <Input readOnly value={mcpUrl} className="font-mono" trailing={<CopyButton value={mcpUrl} label="Copy" />} />
        <Tabs value={client} onValueChange={(v) => setClient(v as McpClient)} className="flex flex-col gap-4">
          <TabsList variant="secondary">
            <TabsTrigger value="claude">Claude</TabsTrigger>
            <TabsTrigger value="chatgpt">ChatGPT</TabsTrigger>
            <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
            <TabsTrigger value="cursor">Cursor</TabsTrigger>
          </TabsList>
          {(['claude', 'chatgpt'] as const).map((c) => (
            <TabsContent key={c} value={c} className="flex flex-col gap-3">
              <Steps steps={OAUTH_STEPS[c]} />
              {/* Signing in goes through this install's Supabase, whose OAuth server starts switched off. */}
              {!isCloud && (
                <p className="text-sm text-foreground-secondary">
                  On a self-hosted install, signing in needs Supabase&apos;s OAuth server once: in your Supabase project,
                  open Authentication, then OAuth Server, turn on Enable the Supabase OAuth Server, set the authorization
                  path to /oauth/consent and allow dynamic client registration. Claude Code and Cursor work with an API key without it.
                </p>
              )}
            </TabsContent>
          ))}
          <TabsContent value="claude-code" className="flex flex-col gap-3">
            <CodeBlock code={claudeCodeCmd} copyValue={claudeCodeCmd.replace(/\\\n\s*/g, ' ')} />
            {keyNote}
          </TabsContent>
          <TabsContent value="cursor" className="flex flex-col gap-3">
            <CodeBlock code={cursorJson} />
            {keyNote}
          </TabsContent>
        </Tabs>
      </Card>
    </SettingsSection>
  );
};

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {steps.map((step, i) => (
        <li key={i} className="flex gap-3 text-sm text-foreground-secondary">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-selected text-xs font-ui text-foreground tabular-nums">
            {i + 1}
          </span>
          <span className="min-w-0">{step}</span>
        </li>
      ))}
    </ol>
  );
}
