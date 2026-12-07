'use client'
/** Research dialog, step 2: suggested topics and the workspace's own, up to MAX_TOPICS ticked. */
import { PlusIcon } from '@heroicons/react/24/outline'
import React, { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { DiscoveredTopic } from '@/lib/prompt-discovery/types'

export const MAX_TOPICS = 12

export interface TopicPick { id?: string; name: string }
export const topicKey = (t: TopicPick) => t.id ?? `new:${t.name.trim().toLowerCase()}`

function topicMeta(t: DiscoveredTopic) {
  if (t.demand > 0) return `${t.demand.toLocaleString()} searches`
  return 'Suggested'
}

function TopicRow({ name, reason, badge, on, disabled, onToggle }: {
  name: string
  reason?: string
  badge?: React.ReactNode
  on: boolean
  disabled: boolean
  onToggle: (on: boolean) => void
}) {
  return (
    <li>
      <div
        role="checkbox"
        aria-checked={on}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        onClick={() => !disabled && onToggle(!on)}
        onKeyDown={(e) => {
          if (disabled || (e.key !== ' ' && e.key !== 'Enter')) return
          e.preventDefault()
          onToggle(!on)
        }}
        className={cn(
          'flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors outline-none',
          'hover:bg-hover focus-visible:bg-hover focus-visible:inset-ring-2 focus-visible:inset-ring-foreground',
          disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
        )}
      >
        <Checkbox checked={on} tabIndex={-1} aria-hidden className="pointer-events-none mt-0.5" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-ui text-foreground">{name}</span>
          {reason && <span className="text-sm text-foreground-secondary">{reason}</span>}
        </div>
        {badge}
      </div>
    </li>
  )
}

function AddTopicRow({ onAdd, disabled }: { onAdd: (name: string) => void; disabled: boolean }) {
  const [value, setValue] = useState('')
  const add = () => { if (value.trim()) { onAdd(value); setValue('') } }
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <PlusIcon className="size-4 shrink-0 text-muted-foreground" />
      <input
        value={value}
        disabled={disabled}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
        placeholder={disabled ? `Up to ${MAX_TOPICS} topics` : 'Add a topic'}
        aria-label="Add a topic"
        className="h-8 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      {value.trim() && (
        <Button size="sm" variant="secondary" onClick={add}>Add</Button>
      )}
    </li>
  )
}

export function TopicsStep(p: {
  loading: boolean
  progress: React.ReactNode
  suggested: DiscoveredTopic[]
  existing: { id: string; name: string }[]
  custom: TopicPick[]
  picked: Map<string, TopicPick>
  onToggle: (t: TopicPick, on: boolean) => void
  onAdd: (name: string) => void
}) {
  const suggestedIds = new Set(p.suggested.map((t) => t.id).filter(Boolean))
  const yours = useMemo(() => p.existing.filter((t) => !suggestedIds.has(t.id)), [p.existing, p.suggested]) // eslint-disable-line react-hooks/exhaustive-deps
  const full = p.picked.size >= MAX_TOPICS
  const row = (t: TopicPick, reason?: string, badge?: React.ReactNode) => {
    const on = p.picked.has(topicKey(t))
    return (
      <TopicRow
        key={topicKey(t)}
        name={t.name}
        reason={reason}
        badge={badge}
        on={on}
        disabled={!on && full}
        onToggle={(v) => p.onToggle(t, v)}
      />
    )
  }

  if (p.loading) {
    return (
      <div className="flex flex-col gap-4 pb-2">
        <div className="rounded-xl bg-subtle px-4 py-3">{p.progress}</div>
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="flex items-start gap-3 px-4 py-3.5">
              <Skeleton className="size-4 rounded-sm" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-3.5" style={{ width: `${34 + ((i * 17) % 30)}%` }} />
                <Skeleton className="h-3" style={{ width: `${58 + ((i * 11) % 30)}%` }} />
              </div>
              <Skeleton className="h-5 w-20 rounded-md" />
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6 pb-2">
      <section className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="heading-section">Suggested topics</h3>
          <span className="text-xs tabular-nums text-muted-foreground">Up to {MAX_TOPICS}</span>
        </div>
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {p.suggested.map((t) => row(
            { id: t.id, name: t.name },
            t.why,
            <span className="flex shrink-0 items-center gap-1.5">
              {t.existing && <Badge variant="outline">Tracked</Badge>}
              <Badge>{topicMeta(t)}</Badge>
            </span>,
          ))}
          {!p.suggested.length && (
            <li className="px-4 py-3 text-sm text-muted-foreground">No suggestions this time. Add your own below.</li>
          )}
        </ul>
      </section>

      <section className="flex flex-col gap-2.5">
        <h3 className="heading-section">Your topics</h3>
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {yours.map((t) => row({ id: t.id, name: t.name }))}
          {p.custom.map((t) => row(t, 'New topic, created when you add its prompts'))}
          <AddTopicRow onAdd={p.onAdd} disabled={full} />
        </ul>
      </section>
    </div>
  )
}
