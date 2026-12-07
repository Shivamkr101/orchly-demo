'use client'
import { PlusIcon, TagIcon, XMarkIcon } from '@heroicons/react/24/outline'

/**
 * Prompt tags in the prompt tables: the chips, the click-to-edit cell, and the bulk Add/Remove
 * dialog behind the selection bar.
 *
 * Tags use the Tables option palette (OPTION_TONE, nextOptionColor) so a tag and a select option in
 * the same colour are the same chip.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/components/ui/toast'
import type { RowAction } from '@/components/ui/data-table'
import { OPTION_TONE, nextOptionColor } from '@/components/ui/option-color'
import { usePromptTags, usePromptTagMutations, type PromptTag } from '@/hooks/usePromptTags'
import { useSampleMode } from '@/lib/edition/sample'
import { cn } from '@/lib/utils'

export const tagTone = (color?: string) => OPTION_TONE[color ?? 'gray'] ?? 'gray'

export function TagChip({ tag, onRemove }: { tag: Pick<PromptTag, 'name' | 'color'>; onRemove?: () => void }) {
  return (
    <Badge size="lg" tone={tagTone(tag.color)} onRemove={onRemove} removeLabel={`Remove ${tag.name}`}>
      {tag.name}
    </Badge>
  )
}

/** A prompt's tags as chips, in the workspace's tag order. Ids with no tag behind them are skipped. */
function PromptTagChips({ ids, tags, className }: { ids: string[]; tags: PromptTag[]; className?: string }) {
  const shown = tags.filter((t) => ids.includes(t.id))
  if (!shown.length) return null
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-1', className)}>
      {shown.map((t) => <TagChip key={t.id} tag={t} />)}
    </div>
  )
}

/** Read-only tag chips for a table cell. Renders nothing before tags load; sample mode reads the sample tags. */
export function PromptTagsReadCell({ workspaceId, ids }: { workspaceId?: string | null; ids?: string[] | null }) {
  const sampleMode = useSampleMode()
  const { data: tags = [] } = usePromptTags(sampleMode ? null : workspaceId)
  return <PromptTagChips ids={ids ?? []} tags={tags} className="py-1" />
}

/**
 * The tag chooser: chosen tags on top as removable chips, then "Find or create a tag", then every
 * other tag. Enter on a name nobody has used creates it. Stays open across toggles; the caller
 * decides when a change is saved.
 */
export function TagPickerPanel({
  tags, selected, onToggle, onCreate, emptyText = 'No tags yet.',
}: {
  tags: PromptTag[]
  selected: string[]
  onToggle: (id: string, on: boolean) => void
  /** Creates a tag and returns it. Absent means this picker cannot create. */
  onCreate?: (name: string) => Promise<PromptTag | null>
  emptyText?: string
}) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const q = query.trim().toLowerCase()

  const chosen = tags.filter((t) => selected.includes(t.id))
  const others = tags.filter((t) => !selected.includes(t.id) && (!q || t.name.toLowerCase().includes(q)))
  const exact = tags.some((t) => t.name.trim().toLowerCase() === q)
  const canCreate = !!onCreate && !!q && !exact

  const create = async () => {
    if (!onCreate || creating) return
    setCreating(true)
    try {
      const tag = await onCreate(query.trim())
      if (tag) {
        onToggle(tag.id, false)
        setQuery('')
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <Command shouldFilter={false}>
      {chosen.length > 0 && (
        <div className="flex flex-wrap gap-1 border-b border-border p-2">
          {chosen.map((t) => <TagChip key={t.id} tag={t} onRemove={() => onToggle(t.id, true)} />)}
        </div>
      )}
      <CommandInput
        autoFocus
        value={query}
        onValueChange={setQuery}
        placeholder={onCreate ? 'Find or create a tag' : 'Find a tag'}
      />
      <CommandList>
        {!others.length && !canCreate && (
          <CommandEmpty>{q ? 'No tag matches that.' : tags.length && !onCreate ? 'Nothing else to pick.' : emptyText}</CommandEmpty>
        )}
        {others.length > 0 && (
          <CommandGroup>
            {others.map((t) => (
              <CommandItem key={t.id} kind="option" value={t.id} onSelect={() => onToggle(t.id, false)}>
                <TagChip tag={t} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {canCreate && (
          <CommandItem value="__create" disabled={creating} onSelect={() => void create()}>
            {creating ? <Spinner /> : <PlusIcon />}
            <span className="shrink-0 text-muted-foreground">Create</span>
            {/* Shown as the chip it becomes, in the colour the server will give it. */}
            <Badge size="lg" tone={tagTone(nextOptionColor(tags.length))}>{query.trim()}</Badge>
          </CommandItem>
        )}
      </CommandList>
    </Command>
  )
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/**
 * A prompt's tags, editable in place. Each toggle shows at once and is saved as the prompt's whole
 * tag set, one save at a time, so a quick run of clicks cannot land out of order.
 */
export function PromptTagCell({ workspaceId, promptId, tagIds }: {
  workspaceId?: string | null
  promptId: string
  tagIds?: string[] | null
}) {
  const sampleMode = useSampleMode()
  const live = !sampleMode && !!workspaceId
  const { data: tags = [] } = usePromptTags(live ? workspaceId : null)
  const { create, assign } = usePromptTagMutations(workspaceId ?? '')
  const [open, setOpen] = useState(false)
  // Tags made in this picker, until the refetched list has them.
  const [made, setMade] = useState<PromptTag[]>([])
  const [draft, setDraft] = useState<string[] | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())

  const server = useMemo(() => tagIds ?? [], [tagIds])
  const current = draft ?? server
  const all = useMemo(() => [...tags, ...made.filter((m) => !tags.some((t) => t.id === m.id))], [tags, made])

  // The draft steps aside once the prompt list comes back saying the same thing.
  useEffect(() => {
    if (draft && sameSet(draft, server)) setDraft(null)
  }, [server, draft])

  if (!live) return <PromptTagChips ids={server} tags={tags} className="py-1" />

  const save = (next: string[]) => {
    setDraft(next)
    chain.current = chain.current.then(() =>
      assign.mutateAsync({ promptIds: [promptId], set: next }).catch((e: Error) => {
        setDraft(null)
        toast.error('Could not save tags', { description: e.message })
      }),
    )
  }

  const toggle = (id: string, on: boolean) => save(on ? current.filter((x) => x !== id) : [...current, id])

  const onCreate = async (name: string) => {
    try {
      const tag = await create.mutateAsync({ name })
      setMade((m) => [...m, tag])
      return tag
    } catch (e) {
      toast.error('Could not create tag', { description: (e as Error).message })
      return null
    }
  }

  return (
    // Stops clicks here (and in the portalled picker, which bubbles through React) opening the row.
    <div className="w-full min-w-0" onClick={(e) => e.stopPropagation()}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="group/tags flex min-h-7 w-full cursor-pointer items-center py-1 text-left">
            {current.length && all.some((t) => current.includes(t.id)) ? (
              <PromptTagChips ids={current} tags={all} />
            ) : (
              <span className="text-sm text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/tags:opacity-100">
                Add tag
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" side="bottom" sideOffset={4} className="w-64 p-0">
          <TagPickerPanel tags={all} selected={current} onToggle={toggle} onCreate={onCreate} />
        </PopoverContent>
      </Popover>
    </div>
  )
}

type BulkMode = 'add' | 'remove'

/**
 * "Add tags" and "Remove tags" for a table's selection bar, plus the dialog they open.
 *
 * A RowAction only gets a click, so each one opens a dialog and resolves when it closes; the table
 * clears the selection after that, whichever way it closed. Empty in sample mode.
 */
export function useBulkTagActions<T>({ workspaceId, idOf, tagIdsOf }: {
  workspaceId?: string | null
  idOf: (row: T) => string
  tagIdsOf: (row: T) => string[] | null | undefined
}): { actions: RowAction<T>[]; dialog: React.ReactNode } {
  const sampleMode = useSampleMode()
  const live = !sampleMode && !!workspaceId
  const [state, setState] = useState<{ mode: BulkMode; rows: T[]; resolve: () => void } | null>(null)

  const openFor = (mode: BulkMode) => (rows: T[]) =>
    new Promise<void>((resolve) => setState({ mode, rows, resolve }))

  const actions: RowAction<T>[] = live
    ? [
        { label: 'Add tags', icon: TagIcon, onSelect: openFor('add') },
        {
          label: 'Remove tags',
          icon: XMarkIcon,
          onSelect: openFor('remove'),
          disabled: (rows) => !rows.some((r) => (tagIdsOf(r) ?? []).length),
        },
      ]
    : []

  const close = () => {
    state?.resolve()
    setState(null)
  }

  const dialog = live && state ? (
    <BulkTagDialog
      workspaceId={workspaceId!}
      mode={state.mode}
      promptIds={state.rows.map(idOf)}
      presentIds={[...new Set(state.rows.flatMap((r) => tagIdsOf(r) ?? []))]}
      onClose={close}
    />
  ) : null

  return { actions, dialog }
}

function BulkTagDialog({ workspaceId, mode, promptIds, presentIds, onClose }: {
  workspaceId: string
  mode: BulkMode
  promptIds: string[]
  /** Tags on at least one selected prompt: the only ones worth offering to remove. */
  presentIds: string[]
  onClose: () => void
}) {
  const { data: tags = [] } = usePromptTags(workspaceId)
  const { create, assign } = usePromptTagMutations(workspaceId)
  const [picked, setPicked] = useState<string[]>([])
  const [made, setMade] = useState<PromptTag[]>([])

  const all = [...tags, ...made.filter((m) => !tags.some((t) => t.id === m.id))]
  const offered = mode === 'remove' ? all.filter((t) => presentIds.includes(t.id)) : all
  const n = promptIds.length
  const noun = `${n} ${n === 1 ? 'prompt' : 'prompts'}`

  const onCreate = async (name: string) => {
    try {
      const tag = await create.mutateAsync({ name })
      setMade((m) => [...m, tag])
      return tag
    } catch (e) {
      toast.error('Could not create tag', { description: (e as Error).message })
      return null
    }
  }

  const apply = async () => {
    try {
      await assign.mutateAsync(mode === 'add' ? { promptIds, add: picked } : { promptIds, remove: picked })
      onClose()
    } catch (e) {
      toast.error('Could not save tags', { description: (e as Error).message })
    }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent size="sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{mode === 'add' ? `Add tags to ${noun}` : `Remove tags from ${noun}`}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="overflow-hidden rounded-lg inset-ring inset-ring-border">
            <TagPickerPanel
              tags={offered}
              selected={picked}
              onToggle={(id, on) => setPicked((p) => (on ? p.filter((x) => x !== id) : [...p, id]))}
              onCreate={mode === 'add' ? onCreate : undefined}
              emptyText={mode === 'add' ? 'No tags yet. Type a name to create one.' : 'None of these prompts have tags.'}
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void apply()} disabled={!picked.length} loading={assign.isPending}>
            {mode === 'add' ? 'Add tags' : 'Remove tags'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
