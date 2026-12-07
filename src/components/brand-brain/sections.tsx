'use client';
import { ClockIcon, ChatBubbleLeftIcon, PlusIcon, MagnifyingGlassIcon, SparklesIcon, CheckIcon, PencilIcon } from '@heroicons/react/24/outline'

/**
 * The Brand Brain sections. Company, Products and Audience are the same view (items in the person's
 * groups); Company adds the banner and About text, Voice adds the tone summary, Strategy is the
 * priorities plus one box to add more, Personal is one open list.
 */
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { BusinessProfileCard } from './business-profile';
import { EmptyState } from '@/components/ui/empty-state';
import { InfoTip } from '@/components/ui/info-tip';
import { PageHeader } from '@/components/ui/page';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription, DialogBody } from '@/components/ui/dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { capability } from '@/lib/edition/capabilities';
import { isPaused, type BrainItem, type BrainSection } from '@/lib/brain/types';
import { GroupBlock, InlineEditor, ItemRow, ListPanel, NewGroup, SourceChip } from './parts';
import { CompanyBanner } from './company-banner';
import { brainHeader } from './shell';
import type { BrainApi, BrainData } from './use-brain';
import { utcDay } from '@/lib/dates/utc';

/** Items of one section, laid out in their groups (ungrouped last), with search when the list is long. */
function ItemsBody({ section, data, api, showFactCheck = true, onResolveConflict }: { section: BrainSection; data: BrainData; api: BrainApi; showFactCheck?: boolean; onResolveConflict: (i: BrainItem) => void }) {
  const [q, setQ] = useState('');
  const items = data.items.filter((i) => i.scope === 'workspace' && i.section === section);
  const shown = q ? items.filter((i) => i.content.toLowerCase().includes(q.toLowerCase())) : items;
  const groups = data.groups.filter((g) => g.section === section);
  const ungrouped = shown.filter((i) => !i.group_id || !groups.some((g) => g.id === i.group_id));
  return (
    <div className="flex flex-col gap-3">
      {items.length > 12 && (
        <Input icon={MagnifyingGlassIcon} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search this section" className="w-72" />
      )}
      {q && shown.length === 0 ? (
        /* A search that hides every group is not the same news as a section nobody has filled in:
           the groups themselves say the second, so this only has to say the first, and undo it. */
        <EmptyState
          variant="section"
          title="No matches"
          action={<Button variant="secondary" size="sm" onClick={() => setQ('')}>Clear search</Button>}
        />
      ) : (
        <>
          {groups.map((g) => {
            const list = shown.filter((i) => i.group_id === g.id);
            if (q && !list.length) return null;
            return <GroupBlock key={g.id} title={g.name} group={g} items={list} api={api} groups={data.groups} section={section} showFactCheck={showFactCheck} onResolveConflict={onResolveConflict} collapsible />;
          })}
          {(ungrouped.length > 0 || groups.length === 0) && (
            <GroupBlock title={groups.length ? 'Not in a group' : 'Everything'} group={null} items={ungrouped} api={api} groups={data.groups} section={section} showFactCheck={showFactCheck} onResolveConflict={onResolveConflict} />
          )}
        </>
      )}
      <NewGroup section={section} api={api} />
    </div>
  );
}

/** The page's primary action: add several statements at once, one per line. */
function AddButton({ section, api, label }: { section: BrainSection; api: BrainApi; label: string }) {
  const [open, setOpen] = useState(false);
  const plural = `${label.replace(/^Add /, '')}s`;
  return (
    <>
      <Button onClick={() => setOpen(true)}><PlusIcon />{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{`Add ${plural}`}</DialogTitle><DialogDescription>One per line. Each becomes an item agents use.</DialogDescription></DialogHeader>
          <form
            className="contents"
            onSubmit={(e) => {
              e.preventDefault();
              const text = String(new FormData(e.currentTarget).get('lines') ?? '');
              const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length >= 3);
              if (lines.length) void api.addItems(lines.map((content) => ({ section, content })));
              setOpen(false);
            }}
          >
            <DialogBody>
              <Textarea name="lines" autoFocus rows={6} aria-label={plural} placeholder="Essential is $49 a month for 30,000 page views." />
            </DialogBody>
            <DialogFooter><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit">{`Add ${plural}`}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function useConflict(data: BrainData | undefined) {
  const [item, setItem] = useState<BrainItem | null>(null);
  const other = item?.conflicts_with ? data?.items.find((i) => i.id === item.conflicts_with) ?? null : null;
  return { item, other, open: setItem, close: () => setItem(null) };
}

function ConflictOption({ label, it, primary, onKeep }: { label: string; it: BrainItem; primary: boolean; onKeep: () => void }) {
  return (
    <Card padding="md" className="flex flex-1 flex-col gap-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-medium text-foreground">{it.content}</div>
      <div><SourceChip item={it} /></div>
      {it.source_ref?.quote && <blockquote className="rounded-lg bg-subtle px-3 py-2 text-sm text-foreground-secondary">“{it.source_ref.quote}”</blockquote>}
      <Button variant={primary ? 'default' : 'secondary'} className="mt-auto self-start" onClick={onKeep}>
        <CheckIcon />Keep this
      </Button>
    </Card>
  );
}

export function ConflictDialog({ item, other, api, onClose }: { item: BrainItem | null; other: BrainItem | null; api: BrainApi; onClose: () => void }) {
  const keep = (action: 'keep' | 'dismiss') => { if (!item) return; void api.resolve(item.id, action); onClose(); };
  return (
    <Dialog open={!!item} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader><DialogTitle>Which is right?</DialogTitle><DialogDescription>Agents use the one you keep. The other stays in history.</DialogDescription></DialogHeader>
        <DialogBody>{item && (
          <div className="flex flex-col gap-4">
            <div className="flex gap-3">
              {other && <ConflictOption label="Agents use now" it={other} primary={false} onKeep={() => keep('dismiss')} />}
              <ConflictOption label="New" it={item} primary onKeep={() => keep('keep')} />
            </div>
            <div className="flex items-center">
              <Button variant="link" onClick={() => { void api.resolve(item.id, 'keep_both'); onClose(); }}>Both are true, keep both</Button>
              <Button variant="secondary" className="ml-auto" onClick={onClose}>Decide later</Button>
            </div>
          </div>
        )}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}

// Company

/** The About text as compact lines: Markdown headings become small bold lines, emphasis and links plain text. */
function overviewLines(md: string): { heading: boolean; text: string }[] {
  return md.split(/\n+/).map((raw) => raw.trim()).filter(Boolean).map((line) => {
    const heading = /^#{1,6}\s/.test(line);
    const text = line.replace(/^#{1,6}\s*/, '').replace(/^[-*]\s+/, '• ').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    return { heading, text };
  });
}

/** A card holding one piece of free text agents read (About, How you sound), edited in place. */
function TextCard({ title, info, value, empty, placeholder, rows = 4, multiline = false, render, onSave }: {
  title: string; info?: string; value: string | null | undefined; empty: string; placeholder: string; rows?: number; multiline?: boolean;
  render?: (v: string) => React.ReactNode; onSave: (v: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <Card>
      <CardHeader actions={!editing && <Button variant="secondary" size="sm" onClick={() => setEditing(true)}><PencilIcon />Edit</Button>}>
        <CardTitle info={info}>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {editing ? (
          <InlineEditor rows={rows} multiline={multiline} initial={value ?? ''} placeholder={placeholder} onSave={(v) => { setEditing(false); onSave(v); }} onCancel={() => setEditing(false)} />
        ) : value ? (render ? render(value) : <p className="whitespace-pre-line text-sm text-foreground-secondary">{value}</p>) : (
          <p className="text-sm text-muted-foreground">{empty}</p>
        )}
      </CardContent>
    </Card>
  );
}

const ADD_LABEL = { company: 'Add company fact', products: 'Add product fact', audience: 'Add audience fact' };

export function SectionView({ section, data, api }: { section: 'company' | 'products' | 'audience'; data: BrainData; api: BrainApi }) {
  const conflict = useConflict(data);
  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader(section)} actions={<AddButton section={section} api={api} label={ADD_LABEL[section]} />} />
      {section === 'company' && (
        <>
          <CompanyBanner data={data} api={api} editable />
          <TextCard
            title="About" info="Every agent reads this first." rows={10} multiline
            value={data.profile?.about_the_brand} empty="Not written yet." placeholder="Who you are and what you do, in a few sentences"
            render={(v) => (
              <div className="line-clamp-12 flex flex-col gap-1.5 text-sm text-foreground-secondary">
                {overviewLines(v).map((l, i) => (l.heading ? <div key={i} className="pt-1 font-semibold text-foreground">{l.text}</div> : <p key={i}>{l.text}</p>))}
              </div>
            )}
            onSave={(v) => void api.saveProfile({ about_the_brand: v })}
          />
        </>
      )}
      {section === 'products' && <BusinessProfileCard data={data} api={api} />}
      <ItemsBody section={section} data={data} api={api} onResolveConflict={conflict.open} />
      <ConflictDialog item={conflict.item} other={conflict.other} api={api} onClose={conflict.close} />
    </div>
  );
}

// Voice

export function VoiceView({ data, api }: { data: BrainData; api: BrainApi }) {
  const conflict = useConflict(data);
  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader('voice')} actions={<AddButton section="voice" api={api} label="Add guideline" />} />
      <TextCard title="How you sound" value={data.profile?.writing_style} empty="Not described yet." placeholder="Describe the tone in a few sentences" onSave={(v) => void api.saveProfile({ writing_style: v })} />
      <ItemsBody section="voice" data={data} api={api} showFactCheck={false} onResolveConflict={conflict.open} />
      <ConflictDialog item={conflict.item} other={conflict.other} api={api} onClose={conflict.close} />
    </div>
  );
}

// Strategy

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/**
 * Strategy: the priorities agents follow now (the first matters most), anything that passed its
 * review date, and one box that turns a few lines or a pasted plan into priorities.
 */
export function StrategyView({ data, api }: { data: BrainData; api: BrainApi }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const priorities = useMemo(() => data.items.filter((i) => i.section === 'strategy' && i.scope === 'workspace' && i.status !== 'off').sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at)), [data.items]);
  const live = priorities.filter((p) => !isPaused(p));
  const paused = priorities.filter((p) => isPaused(p));
  const submit = async () => {
    if (text.trim().length < 10) return;
    setBusy(true);
    const ok = await api.addPriorities(text);
    setBusy(false);
    if (ok) setText('');
  };
  const extend = (id: string) => api.updateItem(id, { review_at: utcDay(Date.now() + 90 * 86_400_000) });
  const ask = capability('askAssistant');
  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader('strategy')}
        actions={ask && <Button variant="secondary" onClick={() => ask('Help me set our strategy priorities for this quarter. Ask me what we are focused on, then save the priorities to Brand Brain.')}><ChatBubbleLeftIcon />Talk it through</Button>} />
      {paused.map((p) => (
        <Alert key={p.id} tone="warning">
          <ClockIcon />
          <AlertTitle>Still true?</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1">“{p.content}” passed its review date, so agents have paused it.</span>
            <Button variant="secondary" size="sm" onClick={() => extend(p.id)}>Keep for 90 days</Button>
            <Button variant="secondary" size="sm" onClick={() => api.updateItem(p.id, { status: 'off' })}>Retire</Button>
          </AlertDescription>
        </Alert>
      ))}
      {live.length > 0 && (
        <ListPanel title="Current priorities" count={live.length} aside={<InfoTip>The first matters most. Agents pause a priority once its review date passes.</InfoTip>}>
          {live.map((p, i) => (
            <ItemRow
              key={p.id} item={p} api={api} groups={data.groups} showFactCheck={false}
              leading={<span className="w-4 text-sm font-medium text-muted-foreground tabular-nums">{i + 1}</span>}
              extra={<>
                {p.review_at && <Badge><ClockIcon />Review {when(p.review_at)}</Badge>}
                {(p.steers ?? []).map((s) => <Badge key={s}>{s === 'recommendations' ? 'Steers recommendations' : 'Steers content'}</Badge>)}
              </>}
            />
          ))}
        </ListPanel>
      )}
      <Card>
        <CardHeader>
          <CardTitle info="Tell any agent in chat too: “we are pushing agencies this quarter” is saved here, with Undo.">{live.length ? 'Add priorities' : 'What are you focused on right now?'}</CardTitle>
          <CardDescription>A few lines or a pasted plan. Each priority can be edited after.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="What you are focused on" placeholder="e.g. Agencies are our main growth channel this quarter. We launch LinkedIn offline sync on 1 October. Push the Professional plan, not Essential." />
          <div><Button variant="ai" onClick={submit} loading={busy} disabled={text.trim().length < 10}>{!busy && <SparklesIcon />}Turn into priorities</Button></div>
        </CardContent>
      </Card>
    </div>
  );
}

// Personal

/** Personal: one list of what agents know about this person, with the add row in the list itself. */
export function PersonalView({ data, api }: { data: BrainData; api: BrainApi }) {
  const [adding, setAdding] = useState(false);
  const mine = data.items.filter((i) => i.scope === 'personal');
  return (
    <div className="flex flex-col gap-section">
      <PageHeader {...brainHeader('personal')}
        actions={<Button onClick={() => setAdding(true)}><PlusIcon />Add note</Button>} />
      <ListPanel title="What agents know about you" count={mine.length}>
        {adding && (
          <div className="border-t border-border px-4 py-3">
            <InlineEditor placeholder="Something about you or how you like to work, in your own words" onSave={(content) => { void api.addItems([{ content, personal: true }]); }} onCancel={() => setAdding(false)} />
          </div>
        )}
        {mine.length === 0 && !adding && (
          <div className="border-t border-border">
            <EmptyState variant="section" title="No notes yet" />
          </div>
        )}
        {mine.map((it) => <ItemRow key={it.id} item={it} api={api} groups={[]} showFactCheck={false} />)}
      </ListPanel>
    </div>
  );
}
