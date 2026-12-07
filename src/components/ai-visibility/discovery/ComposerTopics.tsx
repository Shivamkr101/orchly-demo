'use client'
/** The composer's topic picker: a rail beside the table (full) or a tab bar above it (compact). */
import { PencilIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { cn } from '@/lib/utils'
import { INLINE } from './ComposerCells'
import { plural, type PromptDrafts } from './drafts'

function NewTopicInput({ onAdd, onCancel, placeholder = 'Topic name', className }: {
  onAdd: (name: string) => void
  onCancel: () => void
  placeholder?: string
  className?: string
}) {
  const [name, setName] = useState('')
  const done = () => { if (name.trim()) onAdd(name); else onCancel() }
  return (
    <Input
      autoFocus
      size="sm"
      {...INLINE}
      className={className}
      value={name}
      placeholder={placeholder}
      maxLength={80}
      onChange={(e) => setName(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); done() }
        if (e.key === 'Escape') onCancel()
      }}
    />
  )
}

export function TopicRail({ drafts, selected, onSelect, adding, setAdding, onAddTopic }: {
  drafts: PromptDrafts
  selected: string
  onSelect: (key: string) => void
  adding: boolean
  setAdding: (v: boolean) => void
  onAddTopic: (name: string) => void
}) {
  const confirm = useConfirm()
  const [renaming, setRenaming] = useState<string | null>(null)
  const total = [...drafts.counts.values()].reduce((a, b) => a + b, 0)

  const remove = async (key: string, name: string) => {
    const n = drafts.counts.get(key) ?? 0
    if (n > 0 && !(await confirm({
      title: `Remove ${name}?`,
      description: `Its ${plural(n, 'draft prompt')} ${n === 1 ? 'is' : 'are'} removed too.`,
      action: 'Remove',
    }))) return
    if (selected === key) onSelect('all')
    drafts.removeTopic(key)
  }

  const row = (key: string, name: string, count: number, isNew: boolean) => {
    const active = selected === key
    if (renaming === key) {
      return (
        <div key={key} className="px-0.5 py-0.5">
          <RenameInput
            value={name}
            onDone={(v) => { if (v.trim()) drafts.renameTopic(key, v); setRenaming(null) }}
          />
        </div>
      )
    }
    return (
      <div key={key} className="group/topic relative">
        <button
          type="button"
          onClick={() => onSelect(key)}
          className={cn(
            'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm font-ui text-foreground transition-colors',
            active ? 'bg-active' : 'hover:bg-hover',
          )}
          title={name}
        >
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {isNew && <Badge size="sm" className="group-hover/topic:opacity-0">New</Badge>}
          <span className={cn('shrink-0 text-xs tabular-nums text-muted-foreground', isNew && 'group-hover/topic:opacity-0')}>{count}</span>
        </button>
        {isNew && (
          <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-hover/topic:opacity-100 focus-within:opacity-100">
            <Button variant="ghost" size="icon-xs" onClick={() => setRenaming(key)} title="Rename topic" aria-label="Rename topic">
              <PencilIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" onClick={() => void remove(key, name)} title="Remove topic" aria-label="Remove topic">
              <TrashIcon />
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <aside className="flex w-52 shrink-0 flex-col border-r border-border">
      <div className="px-2.5 py-3">
        <span className="text-xs text-foreground-secondary">Topics</span>
      </div>
      <div className="flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2">
        {row('all', 'All topics', total, false)}
        {drafts.topics.map((t) => row(t.key, t.name, drafts.counts.get(t.key) ?? 0, !t.id))}
      </div>
      <div className="border-t border-border p-1.5">
        {adding ? (
          <NewTopicInput onAdd={(n) => { onAddTopic(n); setAdding(false) }} onCancel={() => setAdding(false)} />
        ) : (
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setAdding(true)}>
            <PlusIcon />
            New topic
          </Button>
        )}
      </div>
    </aside>
  )
}

function RenameInput({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value)
  return (
    <Input
      autoFocus
      size="sm"
      {...INLINE}
      value={v}
      maxLength={80}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => onDone(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onDone(v) }
        if (e.key === 'Escape') onDone(value)
      }}
    />
  )
}

export function TopicTabs({ drafts, selected, onSelect, adding, setAdding, onAddTopic }: {
  drafts: PromptDrafts
  selected: string
  onSelect: (key: string) => void
  adding: boolean
  setAdding: (v: boolean) => void
  onAddTopic: (name: string) => void
}) {
  const total = [...drafts.counts.values()].reduce((a, b) => a + b, 0)
  return (
    <Tabs value={selected} onValueChange={onSelect}>
      <div className="flex min-w-0 items-center gap-2">
        <TabsList variant="secondary" className="min-w-0">
          <TabsTrigger value="all" count={total}>All</TabsTrigger>
          {drafts.topics.map((t) => (
            <TabsTrigger key={t.key} value={t.key} count={drafts.counts.get(t.key) ?? 0}>{t.name}</TabsTrigger>
          ))}
        </TabsList>
        {adding ? (
          <NewTopicInput
            className="w-44 shrink-0"
            onAdd={(n) => { onAddTopic(n); setAdding(false) }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setAdding(true)}>
            <PlusIcon />
            Topic
          </Button>
        )}
      </div>
    </Tabs>
  )
}
