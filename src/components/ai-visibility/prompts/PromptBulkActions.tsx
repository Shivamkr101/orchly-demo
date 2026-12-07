'use client'
import { ArrowPathIcon, CheckBadgeIcon, CheckIcon, CursorArrowRaysIcon, FolderIcon, PauseIcon, PlayIcon, PlusIcon } from '@heroicons/react/24/outline'

/**
 * Everything the prompt tables' selection bar can do: Add tags, Remove tags, Assign topic, Set
 * branding, Set intent, and Activate or Deactivate. Both the Prompts tab and the settings table use this one list, so the bar
 * reads the same on each. Empty in sample mode.
 */

import React, { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { toast } from '@/components/ui/toast'
import type { RowAction } from '@/components/ui/data-table'
import { useTopics } from '@/hooks/useAIVisibilityData'
import { refreshSubscriptionData } from '@/hooks/useSubscriptionData'
import { useSampleMode } from '@/lib/edition/sample'
import { useBulkTagActions } from './PromptTags'
import { LABEL_OPTIONS, labelName, setPromptLabel, type PromptLabelKind } from './PromptLabels'

const plural = (n: number) => `${n} ${n === 1 ? 'prompt' : 'prompts'}`

async function bulkEdit(workspaceId: string, promptIds: string[], patch: { enabled: boolean } | { topic_id: string }) {
  const res = await fetch('/api/ai-visibility/prompts/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace_id: workspaceId, prompt_ids: promptIds, ...patch }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || 'Something went wrong')
  return json as {
    updated: number
    skipped: number
    topic?: { id: string; name: string }
    /** Activate only: prompts left paused because the plan has no room for them. */
    overLimit?: number
    limit?: { used: number; limit: number } | null
  }
}

/** Same endpoint the Topic dialog and Settings use to add a topic. */
async function createTopic(workspaceId: string, name: string) {
  const res = await fetch('/api/ai-visibility/topics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace_id: workspaceId, name }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || 'Could not create the topic')
  return json.topic as { id: string; name: string }
}

export function useBulkPromptActions<T>({ workspaceId, idOf, tagIdsOf, enabledOf, topicIdOf }: {
  workspaceId?: string | null
  idOf: (row: T) => string
  tagIdsOf: (row: T) => string[] | null | undefined
  enabledOf: (row: T) => boolean | undefined
  topicIdOf: (row: T) => string | null | undefined
}): { actions: RowAction<T>[]; dialog: React.ReactNode } {
  const sampleMode = useSampleMode()
  const live = !sampleMode && !!workspaceId
  const qc = useQueryClient()
  const tags = useBulkTagActions<T>({ workspaceId, idOf, tagIdsOf })
  const [topicFor, setTopicFor] = useState<{ rows: T[]; resolve: () => void } | null>(null)
  const [labelFor, setLabelFor] = useState<{ kind: PromptLabelKind; rows: T[]; resolve: () => void } | null>(null)

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['ai-prompts'] })
    qc.invalidateQueries({ queryKey: ['shopping-prompts'] })
    qc.invalidateQueries({ queryKey: ['prompt-tags', workspaceId] })
    qc.invalidateQueries({ queryKey: ['ai-topics'] })
  }

  const setEnabled = (enabled: boolean) => async (rows: T[]) => {
    const ids = rows.filter((r) => (enabledOf(r) !== false) !== enabled).map(idOf)
    if (!ids.length) return
    try {
      const { updated, overLimit = 0, limit } = await bulkEdit(workspaceId!, ids, { enabled })
      refresh()
      // Turning prompts on or off moves the plan's usage, shown on the sidebar and beside Add prompts.
      qc.invalidateQueries({ queryKey: ['prompt-limits'] })
      refreshSubscriptionData()
      if (enabled && overLimit > 0) {
        const cap = limit?.limit ? ` of ${limit.limit.toLocaleString()} prompts` : ''
        const stayed = `${plural(overLimit)} stayed paused because your plan's limit${cap} across workspaces is reached.`
        if (updated > 0) toast.warning(`Activated ${plural(updated)}`, { description: stayed })
        else toast.error('No prompts activated', { description: stayed })
      } else {
        toast.success(`${enabled ? 'Activated' : 'Deactivated'} ${plural(updated)}`)
      }
    } catch (e) {
      toast.error(`Could not ${enabled ? 'activate' : 'deactivate'} prompts`, { description: (e as Error).message })
    }
  }

  const isPaused = (r: T) => enabledOf(r) === false

  const actions: RowAction<T>[] = live
    ? [
        ...tags.actions,
        {
          label: 'Assign topic',
          icon: FolderIcon,
          onSelect: (rows) => new Promise<void>((resolve) => setTopicFor({ rows, resolve })),
        },
        {
          label: 'Set branding',
          icon: CheckBadgeIcon,
          onSelect: (rows) => new Promise<void>((resolve) => setLabelFor({ kind: 'branding', rows, resolve })),
        },
        {
          label: 'Set intent',
          icon: CursorArrowRaysIcon,
          onSelect: (rows) => new Promise<void>((resolve) => setLabelFor({ kind: 'intent', rows, resolve })),
        },
        {
          label: 'Activate',
          icon: PlayIcon,
          hidden: (rows) => !rows.some(isPaused),
          onSelect: setEnabled(true),
        },
        {
          label: 'Deactivate',
          icon: PauseIcon,
          destructive: true,
          hidden: (rows) => rows.every(isPaused),
          confirm: {
            title: (rows) => `Deactivate ${plural(rows.filter((r) => !isPaused(r)).length)}?`,
            description: 'They stop running until you turn them back on.',
            confirmLabel: 'Deactivate',
          },
          onSelect: setEnabled(false),
        },
      ]
    : []

  const closeTopic = () => {
    topicFor?.resolve()
    setTopicFor(null)
  }

  const closeLabel = () => {
    labelFor?.resolve()
    setLabelFor(null)
  }

  const dialog = (
    <>
      {tags.dialog}
      {live && labelFor && (
        <SetLabelDialog
          workspaceId={workspaceId!}
          kind={labelFor.kind}
          promptIds={labelFor.rows.map(idOf)}
          onDone={refresh}
          onClose={closeLabel}
        />
      )}
      {live && topicFor && (
        <AssignTopicDialog
          workspaceId={workspaceId!}
          promptIds={topicFor.rows.map(idOf)}
          currentTopicIds={[...new Set(topicFor.rows.map(topicIdOf).filter(Boolean) as string[])]}
          onDone={refresh}
          onClose={closeTopic}
        />
      )}
    </>
  )

  return { actions, dialog }
}

function AssignTopicDialog({ workspaceId, promptIds, currentTopicIds, onDone, onClose }: {
  workspaceId: string
  promptIds: string[]
  /** The selection's topics. When they all share one, it is marked as where they already are. */
  currentTopicIds: string[]
  onDone: () => void
  onClose: () => void
}) {
  const qc = useQueryClient()
  const { data, isLoading } = useTopics(workspaceId)
  // Topics made here show at once, before the topics query refetches.
  const [made, setMade] = useState<{ id: string; name: string }[]>([])
  const loaded = (data?.data ?? []) as { id: string; name: string }[]
  const topics = [...loaded, ...made.filter((m) => !loaded.some((t) => t.id === m.id))]
    .sort((a, b) => a.name.localeCompare(b.name))
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const name = query.trim()
  const canCreate = !!name && !topics.some((t) => t.name.trim().toLowerCase() === name.toLowerCase())

  const create = async () => {
    if (!canCreate || creating) return
    setCreating(true)
    try {
      const topic = await createTopic(workspaceId, name)
      setMade((m) => [...m, topic])
      setPicked(topic.id)
      setQuery('')
      qc.invalidateQueries({ queryKey: ['ai-topics'] })
    } catch (e) {
      toast.error('Could not create topic', { description: (e as Error).message })
    } finally {
      setCreating(false)
    }
  }
  const only = currentTopicIds.length === 1 ? currentTopicIds[0] : null

  const apply = async () => {
    if (!picked) return
    setSaving(true)
    try {
      const { updated, skipped, topic } = await bulkEdit(workspaceId, promptIds, { topic_id: picked })
      onDone()
      const name = topic?.name ?? 'the topic'
      if (skipped) {
        toast.warning(`Moved ${plural(updated)} to ${name}`, {
          description: `Skipped ${plural(skipped)} already in that topic with the same text and location.`,
        })
      } else {
        toast.success(updated ? `Moved ${plural(updated)} to ${name}` : `Already in ${name}`)
      }
      onClose()
    } catch (e) {
      toast.error('Could not move prompts', { description: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent size="sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Move {plural(promptIds.length)} to a topic</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="overflow-hidden rounded-lg inset-ring inset-ring-border">
            <Command>
              <CommandInput autoFocus value={query} onValueChange={setQuery} placeholder="Find or create a topic" />
              <CommandList>
                {!canCreate && <CommandEmpty>{isLoading ? 'Loading topics…' : 'No topic matches that.'}</CommandEmpty>}
                <CommandGroup>
                  {topics.map((t) => (
                    <CommandItem
                      key={t.id}
                      kind="option"
                      value={`${t.name} ${t.id}`}
                      onSelect={() => setPicked(t.id)}
                    >
                      <span className="min-w-0 flex-1 truncate">{t.name}</span>
                      {only === t.id && <span className="text-xs text-muted-foreground">Current</span>}
                      {picked === t.id && <CheckIcon />}
                    </CommandItem>
                  ))}
                </CommandGroup>
                {canCreate && (
                  <CommandItem value={`__create ${name}`} disabled={creating} onSelect={() => void create()}>
                    {creating ? <Spinner /> : <PlusIcon />}
                    <span className="shrink-0 text-muted-foreground">Create</span>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                  </CommandItem>
                )}
              </CommandList>
            </Command>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void apply()} disabled={!picked} loading={saving}>Move</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SetLabelDialog({ workspaceId, kind, promptIds, onDone, onClose }: {
  workspaceId: string
  kind: PromptLabelKind
  promptIds: string[]
  onDone: () => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const options = [
    ...LABEL_OPTIONS[kind],
    { value: 'auto', label: 'Automatic', icon: ArrowPathIcon },
  ]

  const apply = async () => {
    if (!picked) return
    setSaving(true)
    try {
      const { updated } = await setPromptLabel(workspaceId, promptIds, kind, picked)
      onDone()
      toast.success(picked === 'auto'
        ? `Set ${plural(updated)} to automatic ${kind}`
        : `Set ${plural(updated)} to ${labelName(kind, picked)}`)
      onClose()
    } catch (e) {
      toast.error(`Could not set ${kind}`, { description: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent size="sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Set {kind} for {plural(promptIds.length)}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="overflow-hidden rounded-lg inset-ring inset-ring-border">
            <Command>
              <CommandList>
                <CommandGroup>
                  {options.map((o) => (
                    <CommandItem key={o.value} kind="option" value={o.value} onSelect={() => setPicked(o.value)}>
                      <o.icon />
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      {picked === o.value && <CheckIcon />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void apply()} disabled={!picked} loading={saving}>Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
