'use client';
import { ExclamationTriangleIcon, BuildingOffice2Icon, FlagIcon, ArchiveBoxIcon, PencilIcon, PlusIcon, SparklesIcon, UserIcon, UsersIcon, CheckIcon, XMarkIcon } from '@heroicons/react/24/outline'

/**
 * Brand Brain overview: the company banner, what agents know, what needs a person and what was
 * learned lately.
 */
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Section } from '@/components/ui/section';
import { Progress } from '@/components/ui/progress';
import { isPaused, type BrainSection } from '@/lib/brain/types';
import { SourceChip } from './parts';
import { CompanyBanner } from './company-banner';
import type { BrainApi, BrainData } from './use-brain';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useState } from 'react';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ConflictDialog, useConflict } from './sections';
import { SECTION_LABEL, type BrainItem } from '@/lib/brain/types';
import { Stat, StatGroup } from '@/components/ui/stat';

type Go = (section: string) => void;

const SECTIONS: { key: BrainSection | 'personal'; label: string; icon: React.ComponentType<{ className?: string }>; unit: string; want: number; note: string }[] = [
  { key: 'company', label: 'Company', icon: BuildingOffice2Icon, unit: 'facts', want: 8, note: 'Who you are, positioning, what sets you apart' },
  { key: 'products', label: 'Products', icon: ArchiveBoxIcon, unit: 'facts', want: 10, note: 'Capabilities, plans and pricing, integrations' },
  { key: 'audience', label: 'Audience', icon: UsersIcon, unit: 'facts', want: 5, note: 'Who it is for and not for, in their words' },
  { key: 'strategy', label: 'Strategy', icon: FlagIcon, unit: 'priorities', want: 2, note: 'What matters right now' },
  { key: 'voice', label: 'Voice', icon: PencilIcon, unit: 'guidelines', want: 4, note: 'How you sound, words to use and avoid' },
  { key: 'personal', label: 'Personal', icon: UserIcon, unit: 'notes', want: 1, note: 'How you like to work. Only you see it' },
];

export function OverviewView({ data, api, go }: { data: BrainData; api: BrainApi; go: Go }) {
  const conflict = useConflict(data);
  const [reviewing, setReviewing] = useState(false);
  const live = data.items.filter((i) => i.status === 'active' && !isPaused(i));
  const review = data.items.filter((i) => i.status === 'review');
  const conflicts = review.filter((i) => i.conflicts_with);
  const suggested = review.filter((i) => !i.conflicts_with);
  const count = (k: string) => live.filter((i) => (k === 'personal' ? i.scope === 'personal' : i.scope === 'workspace' && i.section === k)).length;
  const gaps = SECTIONS.filter((s) => s.key !== 'personal' && count(s.key) === 0);
  const recent = [...data.items].filter((i) => i.scope === 'workspace' && i.status !== 'off').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
  const bySource = (src: string) => suggested.filter((i) => i.source === src).length;
  const stats = [
    { a: String(live.filter((i) => i.scope === 'workspace').length), b: 'Facts and guidelines', c: 'Every agent works from these' },
    { a: String(review.length), b: 'Waiting for you', c: conflicts.length ? `${conflicts.length} would update knowledge` : 'Suggestions to keep or dismiss' },
    { a: String(data.files.length), b: 'Files and links', c: 'Searchable by every agent' },
    { a: String(data.competitors), b: 'Competitors tracked', c: 'Shared with AI Visibility' },
  ];
  return (
    <div className="flex flex-col gap-section">
      <CompanyBanner data={data} api={api} actions={<Button onClick={() => go('files')}><PlusIcon />Add knowledge</Button>} />
      <Card>
        <StatGroup columns={4}>
          {stats.map((s) => <Stat key={s.b} label={s.b} value={s.a} description={s.c} />)}
        </StatGroup>
      </Card>
      <Section title="Needs your review" badge={review.length > 0 && <Badge tone="orange">{review.length}</Badge>}>
        {review.length === 0 && gaps.length === 0 ? (
          /* The block stays put when there is nothing in it: a section that comes and goes moves
             everything below it, and "all clear" is worth saying once. */
          <Card>
            <EmptyState
              variant="section"
              icon={CheckIcon}
              title="Nothing needs your review"
            />
          </Card>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {conflicts.slice(0, 2).map((c) => (
              <Card padding="md" key={c.id} className="flex h-full flex-col gap-2.5">
                <div className="flex gap-1.5"><Badge tone="orange"><ExclamationTriangleIcon />Update</Badge>{c.section && <Badge>{SECTION_LABEL[c.section]}</Badge>}</div>
                <div className="line-clamp-3 text-sm text-foreground">{c.content}</div>
                <div className="flex items-center"><SourceChip item={c} /><Button variant="secondary" size="sm" className="ml-auto" onClick={() => conflict.open(c)}>Compare</Button></div>
              </Card>
            ))}
            {(suggested.length > 0 || conflicts.length > 2) && (
              <Card padding="md" className="flex h-full flex-col gap-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {suggested.length > 0 && <Badge tone="amber"><SparklesIcon />{suggested.length} suggested</Badge>}
                  {conflicts.length > 2 && <Badge tone="orange"><ExclamationTriangleIcon />{conflicts.length - 2} more {conflicts.length - 2 === 1 ? 'update' : 'updates'}</Badge>}
                </div>
                <div className="text-sm text-foreground">
                  {suggested.length > 0
                    ? `Drafted from ${[bySource('website') && `your website (${bySource('website')})`, bySource('file') && `your files (${bySource('file')})`].filter(Boolean).join(' and ') || 'your sources'}. Keep what is right; agents use nothing here until you do.`
                    : 'New details that would replace what agents know now. Compare each and keep the right one.'}
                </div>
                <div className="mt-auto flex"><Button variant="secondary" size="sm" className="ml-auto" onClick={() => setReviewing(true)}>Review all {review.length}</Button></div>
              </Card>
            )}
            {gaps.slice(0, 2).map((g) => (
              <Card padding="md" key={g.key} className="flex h-full flex-col gap-2.5">
                <div className="flex gap-1.5"><Badge>Gap</Badge><Badge>{g.label}</Badge></div>
                <div className="text-sm text-foreground">{g.key === 'strategy' ? 'Agents do not know your priorities, so every plan they make is generic.' : `Nothing about ${g.label.toLowerCase()} yet, so agents guess.`}</div>
                <div className="mt-auto flex"><Button variant="secondary" size="sm" className="ml-auto" onClick={() => go(g.key)}>{g.key === 'strategy' ? 'Add priorities' : `Add ${g.label.toLowerCase()} facts`}</Button></div>
              </Card>
            ))}
          </div>
        )}
      </Section>
      <Section title="What agents know">
        <div className="grid grid-cols-3 gap-3">
          {SECTIONS.map((s) => {
            const n = count(s.key);
            const state = n === 0 ? 'empty' : n < s.want ? 'thin' : 'ok';
            const Icon = s.icon;
            return (
              <Card key={s.key} asChild interactive padding="md" className="flex flex-col gap-2.5 text-left">
              <button type="button" onClick={() => go(s.key)}>
                <div className="flex items-center gap-2 text-sm font-medium text-foreground"><Icon className="size-4 text-muted-foreground" />{s.label}<span className="ml-auto">{state === 'empty' ? <Badge>Empty</Badge> : state === 'thin' ? <Badge tone="orange">Thin</Badge> : null}</span></div>
                <div className="text-sm text-foreground-secondary"><span className="font-semibold">{n}</span> {s.unit}</div>
                <Progress value={Math.round((n / s.want) * 100)} tone={state === 'ok' ? 'green' : 'orange'} aria-label={`${s.label} coverage`} />
                <div className="text-xs text-muted-foreground">{s.note}</div>
              </button>
              </Card>
            );
          })}
        </div>
      </Section>
      {recent.length > 0 && (
        <Section title="Recently added">
          <Card className="divide-y divide-border overflow-hidden">
            {recent.map((r) => (
              <div key={r.id} className="flex gap-3 px-4 py-3">
                <div className="min-w-0 flex-1"><div className="text-sm text-foreground">{r.content}</div><div className="mt-1.5 flex gap-1.5"><SourceChip item={r} />{r.section && <Badge>{SECTION_LABEL[r.section]}</Badge>}{r.status === 'review' && <Badge tone="amber">Suggested</Badge>}</div></div>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{new Date(r.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </div>
            ))}
          </Card>
        </Section>
      )}
      <ReviewDialog open={reviewing} onClose={() => setReviewing(false)} items={review} api={api} onCompare={conflict.open} />
      <ConflictDialog item={conflict.item} other={conflict.other} api={api} onClose={conflict.close} />
    </div>
  );
}

/** Everything waiting for a person, settled here: keep or dismiss each, or all at once. */
function ReviewDialog({ open, onClose, items, api, onCompare }: { open: boolean; onClose: () => void; items: BrainItem[]; api: BrainApi; onCompare: (item: BrainItem) => void }) {
  const confirm = useConfirm();
  const suggestions = items.filter((i) => !i.conflicts_with);
  const ids = suggestions.map((i) => i.id);
  return (
    <Dialog open={open && items.length > 0} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader><DialogTitle>{`Needs your review (${items.length})`}</DialogTitle><DialogDescription>Agents use nothing here until you keep it.</DialogDescription></DialogHeader>
        <DialogBody>
          <div className="flex flex-col divide-y divide-border">
            {items.map((it) => (
              <div key={it.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-foreground">{it.content}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <SourceChip item={it} />
                    {it.section && <Badge>{SECTION_LABEL[it.section]}</Badge>}
                    {it.conflicts_with && <Badge tone="orange"><ExclamationTriangleIcon />Would replace a current item</Badge>}
                  </div>
                </div>
                {it.conflicts_with ? (
                  <Button variant="secondary" size="sm" className="shrink-0" onClick={() => onCompare(it)}>Compare</Button>
                ) : (
                  <div className="flex shrink-0 gap-1.5">
                    <Button variant="secondary" size="sm" onClick={() => api.resolve(it.id, 'dismiss')}><XMarkIcon />Dismiss</Button>
                    <Button size="sm" onClick={() => api.resolve(it.id, 'keep')}><CheckIcon />Keep</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </DialogBody>
        {ids.length > 1 && (
          <DialogFooter>
            <Button variant="secondary" onClick={async () => { if (await confirm({ title: `Dismiss all ${ids.length} suggestions?`, description: 'They are deleted. Agents never used them.', action: 'Dismiss all' })) void api.resolveAll({ ids }, 'dismiss'); }}>Dismiss all</Button>
            <Button onClick={() => api.resolveAll({ ids }, 'keep')}>Keep all {ids.length}</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
