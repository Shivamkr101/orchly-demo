'use client';
import { CheckIcon, LinkIcon, ArrowPathIcon, EllipsisHorizontalIcon, MapPinIcon, TrashIcon, PlusIcon } from '@heroicons/react/24/outline'
import { DocumentTextIcon } from '@heroicons/react/24/solid'

/**
 * Where Brand Brain learns from: files and links people add, and their own website. Files stay
 * searchable in full; the facts drafted from them wait here for review.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { DropZone } from '@/components/ui/drop-zone';
import { InfoTip } from '@/components/ui/info-tip';
import { PageHeader } from '@/components/ui/page';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { toast } from '@/components/ui/toast'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { ACCEPTED, MAX_BYTES, extractText } from './extract-text';
import { ListPanel } from './parts';
import { SitemapCard } from './sitemap';
import { brainHeader } from './shell';
import type { BrainApi, BrainData } from './use-brain';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { sample, useSampleMode } from '@/lib/edition/sample';
import { sampleReadOnly } from '@/components/sample-read-only';
import { bareHost } from '@/lib/url';

const FILE_COLS = 'grid grid-cols-[minmax(0,1fr)_150px_90px_130px_28px] gap-4';
const PAGE_COLS = 'grid grid-cols-[minmax(0,1fr)_130px_100px_28px] gap-4';

/* A small grey square holding an icon, beside a file, a link or a step. */
function IconTile({ icon: Icon }: { icon: React.ComponentType<{ className?: string }> }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted inset-ring inset-ring-border">
      <Icon className="size-4 text-muted-foreground" />
    </span>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'Not yet');

export function FilesView({ data, api }: { data: BrainData; api: BrainApi }) {
  const confirm = useConfirm();
  const [uploading, setUploading] = useState<string[]>([]);
  const [link, setLink] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const sampleMode = useSampleMode();

  const upload = async (files: File[]) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return; }
    for (const file of Array.from(files)) {
      if (file.size > MAX_BYTES) { toast.error(`${file.name} is over 25 MB`); continue; }
      setUploading((u) => [...u, file.name]);
      try {
        const text = await extractText(file);
        if (text.trim().length < 50) throw new Error('No readable text in it (a scanned PDF needs text, not images).');
        await api.addFile({ name: file.name, text, type: file.name.split('.').pop()?.toLowerCase() ?? 'text', size: file.size });
        toast(`${file.name} added`, { description: 'Searchable now. Its facts will appear here for review in a minute.' });
      } catch (e) {
        toast.error(`Could not add ${file.name}`, { description: (e as Error).message });
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
      }
    }
    setTimeout(() => void api.refresh(), 45_000);
  };

  const addLink = async () => {
    if (!/^https?:\/\//.test(link.trim())) { toast('Enter a full link, starting with https://'); return; }
    setAddingLink(true);
    const ok = await api.addLink(link.trim());
    setAddingLink(false);
    if (ok) { setLink(''); toast('Link added', { description: 'Searchable now. Its facts will appear here for review in a minute.' }); setTimeout(() => void api.refresh(), 45_000); }
  };

  const reviewFrom = (fileId: string) => data.items.filter((i) => i.status === 'review' && i.source_ref?.file_id === fileId).length;

  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader('files')} />
      <Card>
        <CardHeader>
          <CardTitle info="Agents search the whole text whenever they need detail. Key facts are drafted into the right section for you to keep or dismiss.">Add knowledge</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <DropZone multiple accept={ACCEPTED} onFiles={(f) => void upload(f)} title="Drop files here or click to upload" description="PDF, Word, Markdown, CSV and text, up to 25 MB each. Pricing sheets, sales decks, case studies, product docs." />
          <Field label="Add a link" hint="A case study, a review, a partner page. Agents read it and keep it searchable.">
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void addLink(); }}>
              <Input icon={LinkIcon} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://example.com/customers" aria-label="Link to add" className="flex-1" />
              <Button type="submit" variant="secondary" loading={addingLink} disabled={!link.trim()}>{!addingLink && <PlusIcon />}Add link</Button>
            </form>
          </Field>
        </CardContent>
      </Card>
      <ListPanel title={<div className={cn(FILE_COLS, 'w-full text-sm text-muted-foreground')}><span>Your files and links</span><span>Learned</span><span>Added</span><span>Status</span><span /></div>}>
        {/* The panel stays whatever happens: a heading with its rows silently gone reads as a
            failure, so the list says it is empty instead of vanishing. */}
        {!data.files.length && !uploading.length && (
          <div className="border-t border-border">
            <EmptyState variant="section" title="No files or links yet" />
          </div>
        )}
        {uploading.map((n) => (
          <div key={n} className={cn(FILE_COLS, 'items-center border-t border-border px-4 py-3 text-sm')}>
            <span className="flex items-center gap-2 truncate font-medium text-foreground"><Spinner />{n}</span><span className="text-muted-foreground">Reading</span><span /><span><Badge>Uploading</Badge></span><span />
          </div>
        ))}
        {data.files.map((f) => {
          const waiting = reviewFrom(f.id);
          return (
            <div key={f.id} className={cn(FILE_COLS, 'items-center border-t border-border px-4 py-3')}>
              <div className="flex min-w-0 items-center gap-2.5">
                <IconTile icon={f.url ? LinkIcon : DocumentTextIcon} />
                <div className="min-w-0"><div className="truncate text-sm font-medium text-foreground">{f.name}</div><div className="truncate text-xs text-muted-foreground">{f.url ?? `${f.type.toUpperCase()}, ${f.chunk_count} passages searchable`}</div></div>
              </div>
              <span className="text-sm text-foreground-secondary">{f.status === 'completed' ? `${f.facts_drafted} facts drafted` : f.status === 'failed' ? 'Could not read' : 'Reading'}</span>
              <span className="text-sm text-muted-foreground">{when(f.created_at)}</span>
              <span>
                {waiting > 0
                  ? <span className="flex items-center gap-1.5"><Badge tone="orange">{waiting} to review</Badge><Button variant="ghost" size="icon-xs" title="Keep all" aria-label="Keep all" onClick={() => api.resolveAll({ file_id: f.id }, 'keep')}><CheckIcon /></Button></span>
                  : f.status === 'failed' ? <Badge tone="orange">{f.error ?? 'Failed'}</Badge> : <Badge>Done</Badge>}
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="File options"><EllipsisHorizontalIcon /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {waiting > 0 && <DropdownMenuItem onClick={() => api.resolveAll({ file_id: f.id }, 'dismiss')}>Dismiss its {waiting} suggestions</DropdownMenuItem>}
                  <DropdownMenuItem destructive onClick={async () => { if (await confirm({ title: `Remove "${f.name}"?`, description: 'Agents can no longer search or read it. Items already drafted from it stay.', action: 'Remove' })) api.removeFile(f.id); }}><TrashIcon />Remove</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        })}
      </ListPanel>
    </div>
  );
}

type WebsitePages = { pages: { url: string; title: string | null; pinned: boolean; facts_drafted: number; read_at: string | null }[]; known_pages: number };

export function WebsiteView({ workspaceId, data }: { workspaceId: string; data: BrainData }) {
  const qc = useQueryClient();
  const sampleMode = useSampleMode();
  const { data: site, isLoading } = useQuery({
    queryKey: ['brand-brain-website', sampleMode ? 'sample' : workspaceId],
    queryFn: async () => (sampleMode ? sample<WebsitePages>('brand-brain.website') : (await fetch(`/api/brain/website?workspace_id=${workspaceId}`)).json() as Promise<WebsitePages>),
    staleTime: 60_000,
  });
  const [pin, setPin] = useState('');
  const post = async (body: object) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return null; }
    const res = await fetch('/api/brain/website', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspace_id: workspaceId, ...body }) });
    await qc.invalidateQueries({ queryKey: ['brand-brain-website', workspaceId] });
    return res;
  };
  const reread = async () => {
    const res = await post({ reread: true });
    if (!res) return;
    if (res.ok) { toast('Reading your key pages', { description: 'New facts will appear for review in a few minutes.' }); return; }
    const body = await res.json().catch(() => ({})) as { message?: string; error?: string };
    toast.error('Could not re-read your pages', { description: body.message || body.error });
  };
  const siteHost = bareHost(data.profile?.brand_url);
  const siteUrl = siteHost || 'your website';
  const waiting = (url: string) => data.items.filter((i) => i.status === 'review' && i.source === 'website' && i.source_ref?.url === url).length;
  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader('website')}
        actions={<Button variant="secondary" onClick={() => void reread()}><ArrowPathIcon />Re-read now</Button>} />
      <ListPanel title={<div className={cn(PAGE_COLS, 'w-full text-sm text-muted-foreground')}><span className="flex items-center gap-1">Key pages on {siteUrl}<InfoTip>These pages feed your brand sections. Agents can still look up any page in your sitemap.</InfoTip></span><span>Learned</span><span>Last read</span><span /></div>}>
        {isLoading && <div className="flex justify-center border-t border-border px-4 py-5"><Spinner /></div>}
        {site?.pages.length === 0 && (
          <div className="border-t border-border">
            <EmptyState variant="section" title="No pages indexed yet" />
          </div>
        )}
        {site?.pages.map((p) => (
          <div key={p.url} className={cn(PAGE_COLS, 'items-center border-t border-border px-4 py-3')}>
            <div className="min-w-0"><div className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">{p.pinned && <MapPinIcon className="size-4 text-muted-foreground" />}{p.title?.replace(/&amp;/g, '&') || p.url}</div><div className="truncate text-xs text-muted-foreground">{p.url}</div></div>
            <span className="text-sm text-foreground-secondary">{waiting(p.url) ? <Badge tone="orange">{waiting(p.url)} to review</Badge> : `${p.facts_drafted} facts`}</span>
            <span className="text-sm text-muted-foreground">{when(p.read_at)}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Page options"><EllipsisHorizontalIcon /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {waiting(p.url) > 0 && <DropdownMenuItem onClick={() => sampleMode ? sampleReadOnly('Brand Brain') : fetch('/api/brain/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspace_id: workspaceId, url: p.url, action: 'keep' }) }).then(() => qc.invalidateQueries({ queryKey: ['brand-brain', workspaceId] }))}>Keep its {waiting(p.url)} suggestions</DropdownMenuItem>}
                <DropdownMenuItem onClick={() => post({ url: p.url, pinned: !p.pinned })}>{p.pinned ? 'Unpin' : 'Always read this page'}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
        <form className="flex items-center gap-2 border-t border-border px-4 py-2.5" onSubmit={(e) => { e.preventDefault(); if (!pin.trim()) return; void post({ url: pin.trim(), pinned: true }); setPin(''); }}>
          <Input icon={LinkIcon} value={pin} onChange={(e) => setPin(e.target.value)} placeholder={`Add a key page, e.g. ${siteHost ?? 'example.com'}/customers`} aria-label="Key page to add" size="sm" className="flex-1" />
          <Button type="submit" variant="secondary" size="sm" disabled={!pin.trim()}><PlusIcon />Add page</Button>
        </form>
      </ListPanel>
      <SitemapCard workspaceId={workspaceId} />
    </div>
  );
}
