'use client';
import { ArrowPathIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'

/**
 * Visual identity: the logo, icon and fonts, the brand colours, and up to three example covers.
 * Every agent is given the logo, icon, fonts and colours (lib/brain/prompt.ts), so anything visual it
 * makes (a canvas, an image) matches the brand. When an agent writes an article, the example covers
 * go with the cover-image request so the new cover matches their look.
 */
import { useCallback, useEffect, useState } from 'react';
import { toast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { DropZone } from '@/components/ui/drop-zone';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page';
import { useConfirm } from '@/components/ui/confirm-dialog';
import type { BrainApi, BrainData } from './use-brain';
import { brainHeader } from './shell';
import { sample, useSampleMode } from '@/lib/edition/sample';
import { sampleReadOnly } from '@/components/sample-read-only';

export function VisualView({ data, api, workspaceId }: { data: BrainData; api: BrainApi; workspaceId: string }) {
  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader('visual')} />
      <BrandMarks data={data} api={api} workspaceId={workspaceId} />
      <BrandColours data={data} api={api} />
      <CoverImages workspaceId={workspaceId} />
    </div>
  );
}

/*
 * Logo, icon and fonts. Filled from the brand's website at onboarding; "Get from website" reads them
 * again. Each is a URL or a font name a person can correct by hand.
 */
function BrandMarks({ data, api, workspaceId }: { data: BrainData; api: BrainApi; workspaceId: string }) {
  const p = data.profile;
  const [fetching, setFetching] = useState(false);
  const sampleMode = useSampleMode();
  const fromWebsite = async () => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return; }
    setFetching(true);
    try {
      const res = await fetch('/api/brain/brand-assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspace_id: workspaceId }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'Could not read the website');
      await api.refresh();
      toast('Read from your website', { description: 'Logo, icon and fonts updated.' });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setFetching(false);
    }
  };
  const mark = (label: string, field: 'logo_url' | 'icon_url', url: string | null | undefined, square: boolean) => (
    <div className="flex items-center gap-3">
      <div className={square ? 'flex size-12 shrink-0 items-center justify-center rounded-field bg-subtle inset-ring inset-ring-input' : 'flex h-12 w-32 shrink-0 items-center justify-center rounded-field bg-subtle px-2 inset-ring inset-ring-input'}>
        {url ? <img src={url} alt={label} className="max-h-9 max-w-full object-contain" /> : <span className="text-xs text-muted-foreground">None</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1 text-xs text-foreground-secondary">{label}</div>
        <Input key={url ?? ''} defaultValue={url ?? ''} placeholder="https://…" aria-label={`${label} URL`}
          onBlur={(e) => { const v = e.target.value.trim(); if (v !== (url ?? '')) void api.saveProfile({ [field]: v || null }); }} />
      </div>
    </div>
  );
  const fonts = p?.brand_fonts;
  return (
    <Card>
      <CardHeader actions={<Button variant="secondary" size="sm" loading={fetching} onClick={() => void fromWebsite()}><ArrowPathIcon />Get from website</Button>}>
        <CardTitle info="Agents use these whenever they make something visual, like a landing page, so it carries your real logo and type.">Logo, icon and fonts</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {mark('Logo', 'logo_url', p?.logo_url, false)}
        {mark('Icon', 'icon_url', p?.icon_url, true)}
        <div className="grid grid-cols-2 gap-3">
          {(['heading', 'body'] as const).map((role) => (
            <div key={role}>
              <div className="mb-1 text-xs text-foreground-secondary">{role === 'heading' ? 'Heading font' : 'Body font'}</div>
              <Input key={`${role}:${fonts?.[role] ?? ''}`} defaultValue={fonts?.[role] ?? ''} placeholder="e.g. Inter" aria-label={role === 'heading' ? 'Heading font' : 'Body font'}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v === (fonts?.[role] ?? '')) return;
                  const next = { heading: fonts?.heading ?? v, body: fonts?.body ?? v, [role]: v };
                  void api.saveProfile({ brand_fonts: next.heading || next.body ? next : null });
                }} />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function BrandColours({ data, api }: { data: BrainData; api: BrainApi }) {
  const confirm = useConfirm();
  const colors = data.profile?.brand_colors ?? [];
  const setColors = (next: { name?: string; hex: string }[]) => api.saveProfile({ brand_colors: next });
  return (
    <Card>
      <CardHeader actions={<Button variant="secondary" size="sm" disabled={colors.length >= 6} onClick={() => setColors([...colors, { name: 'New colour', hex: '#888888' }])}><PlusIcon />Add colour</Button>}>
        <CardTitle>Brand colours</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {/* The shell holds this page back until the brain has loaded, so an empty list here is a
            brand with no colours saved, never a colour list still on its way. */}
        {colors.length === 0 && (
          <EmptyState
            variant="section"
            title="No colours yet"
          />
        )}
        {colors.map((c, i) => (
          <div key={i} className="flex items-center gap-2">
            {/* The swatch shows the brand's own colour, so it is the one inline colour here. */}
            <label className="relative size-9 shrink-0 overflow-hidden rounded-field inset-ring inset-ring-input" style={{ background: c.hex }}>
              <input type="color" aria-label={`${c.name ?? 'Colour'} value`} value={c.hex} onChange={(e) => setColors(colors.map((x, k) => (k === i ? { ...x, hex: e.target.value } : x)))} className="absolute inset-0 cursor-pointer opacity-0" />
            </label>
            <Input defaultValue={c.name ?? ''} aria-label="Colour name" onBlur={(e) => setColors(colors.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
            <span className="w-20 font-mono text-xs text-muted-foreground">{c.hex}</span>
            <Button variant="ghost" size="icon" aria-label="Remove colour" onClick={async () => { if (await confirm({ title: `Remove ${c.name || 'this colour'}?`, action: 'Remove' })) setColors(colors.filter((_, k) => k !== i)); }}><TrashIcon /></Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

interface CoverRef { url: string; note?: string; added_at?: string }
const MAX_REFS = 3;
const ACCEPT = 'image/png,image/jpeg,image/webp';

/*
 * Example covers. The empty state is the upload target itself; once there are examples, the free
 * slots become a smaller drop tile beside them. The written "always do or avoid" notes on the
 * profile are not edited here.
 */
function CoverImages({ workspaceId }: { workspaceId: string }) {
  const confirm = useConfirm();
  const [refs, setRefs] = useState<CoverRef[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const sampleMode = useSampleMode();

  const load = useCallback(async () => {
    if (sampleMode) { setRefs(await sample<CoverRef[]>('brand-brain.coverRefs')); return; }
    try {
      const res = await fetch(`/api/brand-profile/cover-refs?workspace_id=${workspaceId}`);
      setRefs((await res.json())?.refs ?? []);
    } catch {
      setRefs([]);
      toast.error('Could not load your example covers');
    }
  }, [workspaceId, sampleMode]);
  useEffect(() => { void load(); }, [load]);

  const upload = async (files: File[]) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return; }
    const batch = files.slice(0, MAX_REFS - (refs?.length ?? 0));
    if (!batch.length) return;
    setUploading(true);
    let added = 0;
    for (const file of batch) {
      try {
        const form = new FormData();
        form.append('file', file);
        const res = await fetch(`/api/brand-profile/cover-refs?workspace_id=${workspaceId}`, { method: 'POST', body: form });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || 'Upload failed');
        setRefs(body.refs);
        added++;
      } catch (err) {
        toast.error((err as Error)?.message || `Could not upload ${file.name}`);
      }
    }
    setUploading(false);
    if (added) toast(added > 1 ? `${added} example covers added` : 'Example cover added', { description: 'New article covers will match this style.' });
  };

  const remove = async (url: string) => {
    if (!refs) return;
    if (sampleMode) { sampleReadOnly('Brand Brain'); return; }
    const ok = await confirm({ title: 'Remove this example cover?', description: 'New covers stop matching it. Covers already made are not affected.', action: 'Remove' });
    if (!ok) return;
    const previous = refs;
    setRefs(refs.filter((r) => r.url !== url));
    try {
      const res = await fetch('/api/brand-profile/cover-refs', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspace_id: workspaceId, url }) });
      if (!res.ok) throw new Error((await res.json())?.error || 'Delete failed');
      toast('Example cover removed');
    } catch (err) {
      setRefs(previous);
      toast.error((err as Error)?.message || 'Could not remove this example');
    }
  };

  return (
    <Card>
      <CardHeader actions={refs && refs.length > 0 && <Badge>{refs.length} of {MAX_REFS}</Badge>}>
        <CardTitle info="Only the look is copied (colours, illustration style, layout, photos or graphics), never the picture itself, so each article still gets its own cover.">Cover images</CardTitle>
      </CardHeader>
      <CardContent>
        {refs === null ? (
          <Skeleton className="h-40 w-full" />
        ) : refs.length === 0 ? (
          <DropZone accept={ACCEPT} multiple busy={uploading} onFiles={upload} title="Upload up to 3 of your article covers" description="Drop images here or click to choose. PNG, JPG or WebP. New covers will match their style." />
        ) : (
          <div className="grid grid-cols-3 gap-4">
            {refs.map((ref) => (
              <div key={ref.url} className="group relative aspect-video overflow-hidden rounded-xl bg-subtle inset-ring inset-ring-input">
                <img src={ref.url} alt="Example cover" className="size-full object-cover" />
                <Button onClick={() => void remove(ref.url)} variant="secondary" size="icon-sm" aria-label="Remove example" className="absolute top-2 right-2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"><TrashIcon /></Button>
              </div>
            ))}
            {refs.length < MAX_REFS && (
              <DropZone compact accept={ACCEPT} multiple busy={uploading} onFiles={upload} title="Add a cover" className="aspect-video" />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
