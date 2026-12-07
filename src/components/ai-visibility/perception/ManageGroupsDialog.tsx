'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { EyeIcon, EyeSlashIcon, MagnifyingGlassIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { toast } from '@/components/ui/toast'
import { cn } from '@/lib/utils'
import { postJson, useInvalidatePerception, usePerceptionGroups } from './use-perception'
import { TrackedBadge } from './parts'

/*
 * Manage attributes / objections. AI's raw phrasings ("terms") are kept as they are; a group is the
 * label on top. Rename, hide, merge and delete a group, move terms between groups, add a quality you
 * want to be known for. Every change applies to all past answers at once: nothing is re-analysed.
 */

const API = '/api/ai-visibility/perception'

export function ManageGroupsDialog({
  open, onOpenChange, workspaceId, kind,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  workspaceId: string
  kind: 'attribute' | 'objection'
}) {
  const { data, isLoading, refetch } = usePerceptionGroups(workspaceId, kind, open)
  const invalidate = useInvalidatePerception()
  const confirm = useConfirm()
  const [selectedGroup, setSelectedGroup] = useState<string | 'unassigned' | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [rename, setRename] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const noun = kind === 'attribute' ? 'attribute' : 'objection'

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of data?.terms ?? []) m.set(t.group_id ?? 'unassigned', (m.get(t.group_id ?? 'unassigned') ?? 0) + 1)
    return m
  }, [data])

  const groups = useMemo(() => (data?.groups ?? [])
    .filter((g) => !filter || g.label.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)), [data, filter, counts])

  useEffect(() => {
    if (!selectedGroup && groups[0]) setSelectedGroup(groups[0].id)
  }, [groups, selectedGroup])

  const current = data?.groups.find((g) => g.id === selectedGroup)
  useEffect(() => { setRename(current?.label ?? ''); setChecked(new Set()) }, [current?.id, current?.label])

  const terms = (data?.terms ?? []).filter((t) => (selectedGroup === 'unassigned' ? !t.group_id : t.group_id === selectedGroup))

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await fn()
      await refetch()
      invalidate()
      toast.success(done)
    } catch (e) {
      toast.error('Could not save', { description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const saveRename = () => current && rename.trim() && rename.trim() !== current.label &&
    run(() => postJson(`${API}/groups/${current.id}`, { workspace_id: workspaceId, label: rename.trim() }, 'PATCH'), 'Renamed')
  const toggleHidden = () => current &&
    run(() => postJson(`${API}/groups/${current.id}`, { workspace_id: workspaceId, hidden: !current.hidden }, 'PATCH'), current.hidden ? 'Shown again' : 'Hidden from the views')
  const remove = async () => {
    if (!current) return
    if (!(await confirm({ title: `Delete "${current.label}"?`, description: `Its phrasings stay and become unassigned, so you can move them elsewhere. ${current.origin === 'target' ? 'Its best-for prompt is removed too.' : ''}`, action: 'Delete' }))) return
    await run(() => fetch(`${API}/groups/${current.id}?workspace_id=${workspaceId}`, { method: 'DELETE' }).then((r) => { if (!r.ok) throw new Error('Delete failed') }), 'Deleted')
    setSelectedGroup(null)
  }
  const move = (to: string) => run(
    () => postJson(`${API}/terms/move`, { workspace_id: workspaceId, term_ids: [...checked], group_id: to === 'unassigned' ? null : to }),
    `Moved ${checked.size} ${checked.size === 1 ? 'phrasing' : 'phrasings'}`,
  )
  const mergeInto = (to: string) => current && run(
    () => postJson(`${API}/groups/merge`, { workspace_id: workspaceId, target_id: to, source_ids: [current.id] }),
    'Merged',
  ).then(() => setSelectedGroup(to))
  const add = () => newLabel.trim() && run(
    () => postJson(`${API}/groups`, { workspace_id: workspaceId, label: newLabel.trim() }),
    'Added. Its best-for prompt runs with the next weekly set.',
  ).then(() => setNewLabel(''))

  const others = (data?.groups ?? []).filter((g) => g.id !== selectedGroup)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="2xl" height="fill">
        <DialogHeader>
          <DialogTitle>Manage {noun}s</DialogTitle>
          <DialogDescription>Rename, hide or merge {noun}s, or move phrasings between them. Changes apply to every past answer at once.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid min-h-0 flex-1 grid-cols-[16rem_1fr] gap-0 overflow-hidden rounded-xl border border-border p-0">
          <div className="flex min-h-0 flex-col border-r border-border">
            <div className="relative border-b border-border p-2">
              <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-4.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="perception-group-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Search ${noun}s`} className="pl-8" />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {isLoading ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="mb-1 h-8" />) : (
                <>
                  {groups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setSelectedGroup(g.id)}
                      className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-hover', selectedGroup === g.id && 'bg-selected', g.hidden && 'text-muted-foreground')}
                    >
                      <span className="min-w-0 flex-1 truncate">{g.label}</span>
                      {g.origin === 'target' && <TrackedBadge />}
                      <span className="text-xs tabular-nums text-muted-foreground">{counts.get(g.id) ?? 0}</span>
                    </button>
                  ))}
                  {(counts.get('unassigned') ?? 0) > 0 && (
                    <button type="button" onClick={() => setSelectedGroup('unassigned')} className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-muted-foreground hover:bg-hover', selectedGroup === 'unassigned' && 'bg-selected')}>
                      <span className="flex-1">Unassigned</span>
                      <span className="text-xs tabular-nums">{counts.get('unassigned')}</span>
                    </button>
                  )}
                </>
              )}
            </div>
            {kind === 'attribute' && (
              <div className="flex gap-1.5 border-t border-border p-2">
                <Input id="perception-new-attribute" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Quality to track" onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
                <Button size="icon" variant="secondary" onClick={add} disabled={!newLabel.trim() || busy} title="Add a quality you want AI to know you for"><PlusIcon /></Button>
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-col">
            {current && (
              <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
                <Input id="perception-rename" value={rename} onChange={(e) => setRename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveRename() }} className="max-w-72" />
                <Button variant="secondary" size="sm" onClick={saveRename} disabled={busy || !rename.trim() || rename.trim() === current.label}>Rename</Button>
                <Select onValueChange={mergeInto}>
                  <SelectTrigger className="w-44" size="sm"><SelectValue placeholder="Merge into..." /></SelectTrigger>
                  <SelectContent>{others.map((g) => <SelectItem key={g.id} value={g.id}>{g.label}</SelectItem>)}</SelectContent>
                </Select>
                <span className="ml-auto flex gap-1">
                  <Button variant="ghost" size="sm" onClick={toggleHidden} disabled={busy}>{current.hidden ? <><EyeIcon />Show</> : <><EyeSlashIcon />Hide</>}</Button>
                  <Button variant="destructive-ghost" size="sm" onClick={remove} disabled={busy}><TrashIcon />Delete</Button>
                </span>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {terms.length ? terms.map((t) => (
                <label key={t.id} className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-sm hover:bg-hover">
                  <Checkbox
                    checked={checked.has(t.id)}
                    onCheckedChange={(v) => setChecked((prev) => { const n = new Set(prev); if (v) n.add(t.id); else n.delete(t.id); return n })}
                  />
                  <span className="min-w-0 flex-1 truncate">{t.text}</span>
                  {t.pinned && <Badge size="sm">Placed by you</Badge>}
                  <span className="text-xs tabular-nums text-muted-foreground">{t.occurrences}</span>
                </label>
              )) : (
                <p className="p-4 text-sm text-muted-foreground">{current?.origin === 'target' ? 'No phrasings yet. Terms AI uses for this quality will gather here.' : 'No phrasings.'}</p>
              )}
            </div>
            {checked.size > 0 && (
              <div className="flex items-center gap-2 border-t border-border p-2 text-sm">
                <span className="text-muted-foreground">{checked.size} selected</span>
                <Select onValueChange={move}>
                  <SelectTrigger className="ml-auto w-52" size="sm"><SelectValue placeholder="Move to..." /></SelectTrigger>
                  <SelectContent>
                    {others.map((g) => <SelectItem key={g.id} value={g.id}>{g.label}</SelectItem>)}
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
