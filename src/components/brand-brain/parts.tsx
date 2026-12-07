'use client';
import { CheckIcon, ChevronRightIcon, ArrowTurnDownRightIcon, DocumentTextIcon, GlobeAltIcon, Square3Stack3DIcon, ChatBubbleLeftIcon, EllipsisHorizontalIcon, PencilIcon, PlusIcon, TrashIcon, UserIcon, XMarkIcon, ExclamationTriangleIcon, BuildingOffice2Icon } from '@heroicons/react/24/outline'

/**
 * Building blocks of the Brand Brain page: the source chip, one item row (edit in
 * place, switch fact-checking, move, turn off, delete, keep or dismiss a suggestion) and a group of
 * items with its own menu and an inline "add". Every brand section is these, arranged.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Switch } from '@/components/ui/switch';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { BrainGroup, BrainItem, BrainSection } from '@/lib/brain/types';
import type { BrainApi } from './use-brain';

/* A card holding a list: a tinted header band (title, count, extras), then hairline rows. */
export function ListPanel({ title, count, aside, children }: { title: React.ReactNode; count?: number; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 bg-subtle px-4 py-2.5">
        {typeof title === 'string' ? <span className="heading-group">{title}</span> : title}
        {count !== undefined && <span className="text-sm text-muted-foreground tabular-nums">{count}</span>}
        {aside && <div className="ml-auto flex items-center gap-1">{aside}</div>}
      </div>
      {children}
    </Card>
  );
}

const SOURCE: Record<string, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  website: { label: 'Website', icon: GlobeAltIcon },
  file: { label: 'File', icon: DocumentTextIcon },
  conversation: { label: 'Conversation', icon: ChatBubbleLeftIcon },
  onboarding: { label: 'Setup', icon: GlobeAltIcon },
  you: { label: 'You', icon: UserIcon },
  profile: { label: 'Brand profile', icon: BuildingOffice2Icon },
};

/**
 * Where an item came from, the same chip on every tab: a quiet "Source" and then the page, file or
 * person. Neutral, since it is provenance rather than a status; the quote it was drafted from is
 * its tooltip.
 */
export function SourceChip({ item }: { item: Pick<BrainItem, 'source' | 'source_ref'> }) {
  const s = SOURCE[item.source] ?? SOURCE.you;
  const Icon = s.icon;
  const path = item.source === 'website' && item.source_ref?.url ? item.source_ref.url.replace(/^(https?:\/\/)?[^/]+/, '') : null;
  const detail = path != null ? (path && path !== '/' ? path : 'Home page')
    : item.source === 'file' && item.source_ref?.file_name ? item.source_ref.file_name : null;
  return (
    <Badge variant="outline" title={item.source_ref?.quote ? `“${item.source_ref.quote}”` : undefined} className="max-w-64">
      <span className="text-muted-foreground">Source</span>
      <Icon /><span className="truncate">{detail ?? s.label}</span>
    </Badge>
  );
}

/** The standard multi-line box (resizable). Enter saves (Cmd+Enter when multiline), Escape cancels; leaving it saves too. */
export function InlineEditor({ initial, placeholder, onSave, onCancel, autoFocus = true, rows = 3, multiline = false }: { initial?: string; placeholder?: string; onSave: (text: string) => void; onCancel?: () => void; autoFocus?: boolean; rows?: number; multiline?: boolean }) {
  const [text, setText] = useState(initial ?? '');
  const commit = () => {
    const t = text.trim();
    if (t && t !== (initial ?? '').trim()) onSave(t);
    else onCancel?.();
  };
  return (
    <Textarea
      autoFocus={autoFocus}
      value={text}
      rows={rows}
      placeholder={placeholder}
      aria-label={placeholder ?? 'Edit'}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        // multiline: Enter is a new paragraph and Cmd/Ctrl+Enter saves.
        if (e.key === 'Enter' && (multiline ? e.metaKey || e.ctrlKey : !e.shiftKey)) { e.preventDefault(); commit(); if (!initial) setText(''); }
        if (e.key === 'Escape') { setText(initial ?? ''); onCancel?.(); }
      }}
    />
  );
}

export function ItemRow({ item, api, groups, showFactCheck = true, onResolveConflict, leading, extra }: {
  item: BrainItem;
  /** Before the text: a rank number. */
  leading?: React.ReactNode;
  /** More chips after the source: a review date, what it steers. */
  extra?: React.ReactNode;
  api: BrainApi;
  groups: BrainGroup[];
  showFactCheck?: boolean;
  onResolveConflict?: (item: BrainItem) => void;
}) {
  const [editing, setEditing] = useState(false);
  const confirm = useConfirm();
  const review = item.status === 'review';
  const off = item.status === 'off';
  const sectionGroups = groups.filter((g) => g.section === item.section && g.id !== item.group_id);
  return (
    <div className={cn('group grid items-start gap-4 border-t border-border px-4 py-3', leading ? 'grid-cols-[auto_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto]', review && 'tone-amber bg-tone/40')}>
      {leading}
      <div className="min-w-0">
        {editing ? (
          <InlineEditor initial={item.content} onSave={(content) => { setEditing(false); void api.updateItem(item.id, { content }); }} onCancel={() => setEditing(false)} />
        ) : (
          <button type="button" onClick={() => setEditing(true)} className={cn('block w-full cursor-text text-left text-sm text-foreground', off && 'text-muted-foreground line-through')}>
            {item.content}
          </button>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <SourceChip item={item} />
          {item.kind === 'guideline' && item.section !== 'voice' && item.section !== 'strategy' && <Badge tone="purple">Guideline</Badge>}
          {off && <Badge>Off</Badge>}
          {review && item.conflicts_with && (
            <>
              <Badge tone="orange"><ExclamationTriangleIcon />Would replace a current item</Badge>
              <Button variant="link" size="xs" onClick={() => onResolveConflict?.(item)}>Compare</Button>
            </>
          )}
          {review && !item.conflicts_with && <Badge tone="amber">Suggested</Badge>}
          {extra}
        </div>
        {review && !item.conflicts_with && (
          <div className="mt-2 flex gap-1.5">
            <Button size="sm" onClick={() => api.resolve(item.id, 'keep')}><CheckIcon />Keep</Button>
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>Edit</Button>
            <Button variant="secondary" size="sm" onClick={() => api.resolve(item.id, 'dismiss')}>Dismiss</Button>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 pt-0.5">
        {showFactCheck && item.kind === 'fact' && !review && (
          <Switch checked={item.fact_check} onCheckedChange={(v) => api.updateItem(item.id, { fact_check: v })} aria-label="Use to fact-check AI answers" title="Use to fact-check AI answers" />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Item options" className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"><EllipsisHorizontalIcon /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={() => setEditing(true)}><PencilIcon />Edit</DropdownMenuItem>
            {item.section && (sectionGroups.length > 0 || item.group_id) && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><Square3Stack3DIcon />Move to group</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  {sectionGroups.map((g) => <DropdownMenuItem key={g.id} onClick={() => api.updateItem(item.id, { group_id: g.id })}>{g.name}</DropdownMenuItem>)}
                  {item.group_id && <DropdownMenuItem onClick={() => api.updateItem(item.id, { group_id: null })}>No group</DropdownMenuItem>}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {!review && (
              <DropdownMenuItem onClick={() => api.updateItem(item.id, { status: off ? 'active' : 'off' })}>
                <ArrowTurnDownRightIcon />{off ? 'Turn back on' : 'Turn off (keep, agents ignore it)'}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={async () => { if (await confirm({ title: 'Delete this item?', description: 'Agents stop using it right away. This cannot be undone.' })) api.removeItem(item.id); }} destructive><TrashIcon />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

export function GroupBlock({ title, group, items, api, groups, section, showFactCheck, onResolveConflict, collapsible = false }: {
  title: string;
  group: BrainGroup | null;
  items: BrainItem[];
  api: BrainApi;
  groups: BrainGroup[];
  section: BrainSection;
  showFactCheck?: boolean;
  onResolveConflict?: (item: BrainItem) => void;
  collapsible?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [open, setOpen] = useState(true);
  const confirm = useConfirm();
  return (
    <ListPanel
      title={
        <>
          {collapsible && (
            <Button variant="ghost" size="icon-xs" aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen((o) => !o)}>
              <ChevronRightIcon className={cn('transition-transform', open && 'rotate-90')} />
            </Button>
          )}
          {renaming && group ? (
            <Input
              autoFocus
              defaultValue={group.name}
              aria-label="Group name"
              onBlur={(e) => { setRenaming(false); const v = e.target.value.trim(); if (v && v !== group.name) void api.renameGroup(group.id, v); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(false); }}
              size="sm" className="w-64"
            />
          ) : (
            <span className="text-sm font-medium text-foreground">{title}</span>
          )}
        </>
      }
      count={items.length}
      aside={
        <>
          <Button variant="ghost" size="icon-xs" onClick={() => { setOpen(true); setAdding(true); }} aria-label={`Add to ${title}`} title={`Add to ${title}`}><PlusIcon /></Button>
          {group && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label="Group options"><EllipsisHorizontalIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => setRenaming(true)}><PencilIcon />Rename</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onClick={async () => { if (await confirm({ title: `Delete the group "${group.name}"?`, description: 'Its items stay in this section, without a group.', action: 'Delete group' })) api.deleteGroup(group.id); }}><XMarkIcon />Delete group (keeps its items)</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      }
    >
      {open && items.length === 0 && !adding && (
        <div className="border-t border-border"><EmptyState variant="section" title="Nothing here yet" /></div>
      )}
      {open && items.map((it) => <ItemRow key={it.id} item={it} api={api} groups={groups} showFactCheck={showFactCheck} onResolveConflict={onResolveConflict} />)}
      {open && adding && (
        <div className="border-t border-border px-4 py-3">
          <InlineEditor
            placeholder={`New item in ${title.toLowerCase()}`}
            onSave={(content) => { void api.addItems([{ section, content, group: group?.name ?? null }]); }}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}
    </ListPanel>
  );
}

export function NewGroup({ section, api }: { section: BrainSection; api: BrainApi }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div>
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><PlusIcon />New group</Button>
      </div>
    );
  }
  return (
    <Input
      autoFocus
      placeholder="Group name, e.g. Plans and pricing"
      aria-label="New group name"
      onBlur={(e) => { const v = e.target.value.trim(); setOpen(false); if (v) void api.createGroup(section, v); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setOpen(false); }}
      className="w-72"
    />
  );
}
