'use client'
import { PencilIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'

/**
 * Tags on the AI-visibility settings page: every prompt tag with its colour, how many prompts carry
 * it, rename in place and delete. Tagging itself happens in the prompt tables.
 */

import React, { useEffect, useState } from 'react'
import { PageBody } from '@/components/ui/page'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { toast } from '@/components/ui/toast'
import { ColorPicker } from '@/components/ui/option-color'
import { usePromptTags, usePromptTagMutations, type PromptTag, type TagColor } from '@/hooks/usePromptTags'
import { TagChip } from './prompts/PromptTags'

export function PromptTagsSettings({ workspaceId, sampleMode }: { workspaceId?: string | null; sampleMode: boolean }) {
  const { data: tags = [], isLoading } = usePromptTags(sampleMode ? null : workspaceId)
  const { create } = usePromptTagMutations(workspaceId ?? '')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  const cancelNew = () => { setAdding(false); setName(''); setError(null) }

  const submitNew = async () => {
    if (!name.trim() || create.isPending) return
    try {
      await create.mutateAsync({ name: name.trim() })
      cancelNew()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <PageBody className="gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="heading-section">Tags</h3>
          <p className="mt-0.5 text-xm text-muted-foreground">
            Your own labels for prompts. Tag them in the prompt tables, then filter by them anywhere.
          </p>
        </div>
        {!sampleMode && !adding && (
          <Button onClick={() => setAdding(true)} className="shrink-0">
            <PlusIcon />
            New Tag
          </Button>
        )}
      </div>

      {adding && (
        <Card>
          <form
            className="flex items-start gap-2 p-card"
            onSubmit={(e) => { e.preventDefault(); void submitNew() }}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <Input
                autoFocus
                placeholder="Tag name"
                value={name}
                maxLength={60}
                onChange={(e) => { setName(e.target.value); setError(null) }}
                onKeyDown={(e) => { if (e.key === 'Escape') cancelNew() }}
                aria-invalid={!!error}
              />
              {error && <p className="text-xs tone-red text-tone-fg">{error}</p>}
            </div>
            <Button type="submit" disabled={!name.trim()} loading={create.isPending}>Create</Button>
            <Button type="button" variant="secondary" onClick={cancelNew}>Cancel</Button>
          </form>
        </Card>
      )}

      {sampleMode ? (
        <Card>
          <EmptyState variant="section" art="tag" title="Not available with sample data" />
        </Card>
      ) : isLoading ? (
        <Card>
          <div className="divide-y divide-border">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 px-card py-3">
                <Skeleton className="size-6 rounded-md" />
                <Skeleton className="h-5 w-32" />
              </div>
            ))}
          </div>
        </Card>
      ) : tags.length === 0 ? (
        !adding && (
          <Card>
            <EmptyState
              variant="section"
              art="tag"
              title="No tags yet"
              description="Tag prompts to filter every AI Visibility and Shopping page by them."
              action={<Button onClick={() => setAdding(true)}><PlusIcon />New Tag</Button>}
            />
          </Card>
        )
      ) : (
        <Card>
          <div className="divide-y divide-border">
            {tags.map((t) => <TagRow key={t.id} tag={t} workspaceId={workspaceId!} />)}
          </div>
        </Card>
      )}
    </PageBody>
  )
}

function TagRow({ tag, workspaceId }: { tag: PromptTag; workspaceId: string }) {
  const { update, remove } = usePromptTagMutations(workspaceId)
  const confirm = useConfirm()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(tag.name)

  // Picks up a rename made anywhere else.
  useEffect(() => { setName(tag.name) }, [tag.name])

  const rename = async () => {
    // Enter commits and the unmounting input can still blur: save once.
    if (!editing) return
    setEditing(false)
    const next = name.trim()
    if (!next || next === tag.name) { setName(tag.name); return }
    try {
      await update.mutateAsync({ id: tag.id, name: next })
    } catch (e) {
      setName(tag.name)
      toast.error('Could not rename tag', { description: (e as Error).message })
    }
  }

  const recolor = (color: string) => {
    update.mutate({ id: tag.id, color: color as TagColor }, {
      onError: (e) => toast.error('Could not change colour', { description: e.message }),
    })
  }

  const onDelete = async () => {
    const n = tag.prompt_count
    const ok = await confirm({
      title: `Delete "${tag.name}"?`,
      description: n > 0
        ? `It comes off ${n} ${n === 1 ? 'prompt' : 'prompts'}. The prompts and their history stay as they are.`
        : 'It isn’t on any prompt yet.',
      action: 'Delete',
    })
    if (!ok) return
    remove.mutate(tag.id, {
      onError: (e) => toast.error('Could not delete tag', { description: e.message }),
    })
  }

  return (
    <div className="flex items-center gap-3 px-card py-2.5">
      <ColorPicker color={tag.color} onPick={recolor} />
      <div className="min-w-0 flex-1">
        {editing ? (
          <Input
            size="sm"
            autoFocus
            className="max-w-xs"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void rename() }
              if (e.key === 'Escape') { setName(tag.name); setEditing(false) }
            }}
            aria-label="Tag name"
          />
        ) : (
          <button type="button" className="max-w-full cursor-text" onClick={() => setEditing(true)} aria-label={`Rename ${tag.name}`}>
            <TagChip tag={{ name: name || tag.name, color: tag.color }} />
          </button>
        )}
      </div>
      <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
        {tag.prompt_count} {tag.prompt_count === 1 ? 'prompt' : 'prompts'}
      </span>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button variant="ghost" size="icon-sm" aria-label="Rename" onClick={() => setEditing(true)}>
          <PencilIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={() => void onDelete()} disabled={remove.isPending}>
          <TrashIcon />
        </Button>
      </div>
    </div>
  )
}
