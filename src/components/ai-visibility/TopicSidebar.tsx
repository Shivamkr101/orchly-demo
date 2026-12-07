'use client'
import { PlusIcon, PencilIcon, TrashIcon } from '@heroicons/react/24/outline'

/**
 * Topic rail, shared by the Prompts page and the Topics & Prompts settings panel. A rail rather than
 * a filter-row multi-select, so the spread of prompts across topics is always visible. Settings'
 * rename and delete are optional row actions rather than a second copy of this component.
 */

import React, { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'

export interface TopicItem {
  id: string
  name: string
  promptCount?: number
}

export function TopicSidebar({
  topics, selectedTopic, onSelect, onNewTopic, onEditTopic, onDeleteTopic,
  totalCount, loading, className, width = 'w-56', newTopicLabel,
}: {
  topics: TopicItem[]
  /** 'all' or a topic id. */
  selectedTopic: string
  onSelect: (topicId: string) => void
  onNewTopic?: () => void
  /** Row actions, revealed on hover. Omit for a read-only rail. */
  onEditTopic?: (topic: TopicItem) => void
  onDeleteTopic?: (topic: TopicItem) => void
  /** Prompts across every topic, so "All topics" can carry a count too. */
  totalCount?: number
  loading?: boolean
  className?: string
  width?: string
  /** Text for the add control; icon-only when omitted. */
  newTopicLabel?: string
}) {
  const sorted = useMemo(
    () => [...topics].sort((a, b) => (b.promptCount ?? 0) - (a.promptCount ?? 0) || a.name.localeCompare(b.name)),
    [topics],
  )

  // Names truncate at this width, so the full one lives in a tooltip rather than a native title,
  // which is slow to appear and styled by the browser.
  const Row = ({ topic, name, count }: { topic?: TopicItem; name: string; count?: number }) => {
    const id = topic?.id ?? 'all'
    const active = selectedTopic === id
    const hasActions = !!topic && !!(onEditTopic || onDeleteTopic)
    return (
      <div className="group/topic relative">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => onSelect(id)}
              className={cn(
                // The app's list-row convention: black name, hover fill, the chosen row on --active.
                'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm font-ui text-foreground transition-colors',
                active ? 'bg-active' : 'hover:bg-hover',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {count != null && (
                <span className={cn(
                  'shrink-0 text-xs tabular-nums',
                  hasActions && 'group-hover/topic:opacity-0',
                  'text-muted-foreground',
                )}>
                  {count}
                </span>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">
            <div className="font-medium">{name}</div>
            {count != null && <div className="mt-0.5 text-inverse-foreground/70">{count} prompt{count === 1 ? '' : 's'} tracked</div>}
          </TooltipContent>
        </Tooltip>

        {/* Rename / delete sit over the count, which fades out, so the row needs no extra width. */}
        {hasActions && (
          <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-hover/topic:opacity-100">
            {onEditTopic && (
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={(e) => { e.stopPropagation(); onEditTopic(topic!) }}
                title="Rename topic"
                aria-label="Rename topic"
              >
                <PencilIcon />
              </Button>
            )}
            {onDeleteTopic && (
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={(e) => { e.stopPropagation(); onDeleteTopic(topic!) }}
                title="Delete topic"
                aria-label="Delete topic"
              >
                <TrashIcon />
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <aside className={cn('flex shrink-0 flex-col border-r border-border', width, className)}>
      <div className="flex items-center justify-between px-2.5 py-3">
        <span className="text-xs text-foreground-secondary">Topics</span>
        {onNewTopic && (
          newTopicLabel ? (
            <Button variant="ghost" size="xs" onClick={onNewTopic}>
              <PlusIcon />
              {newTopicLabel}
            </Button>
          ) : (
            <Button variant="ghost" size="icon-xs" onClick={onNewTopic} title="New topic" aria-label="New topic">
              <PlusIcon />
            </Button>
          )
        )}
      </div>

      <div className="flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-3">
        <Row name="All topics" count={totalCount} />
        {loading ? (
          <div className="space-y-1.5 px-1.5 pt-2">
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-7" />)}
          </div>
        ) : sorted.length === 0 ? (
          <EmptyState
            variant="section"
            height="fit"
            art="tag"
            title="No topics yet"
          />
        ) : (
          sorted.map((t) => <Row key={t.id} topic={t} name={t.name} count={t.promptCount} />)
        )}
      </div>
    </aside>
  )
}
