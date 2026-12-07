import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * A Notion-style property list: a neutral icon, a label, and the value beside it, one fact per row.
 * For the facts about one thing (a page, a record), where a grid of cards is too heavy to scan.
 * Two columns when there is room.
 *
 *   <Properties>
 *     <Property icon={ClockIcon} label="Response time" hint="Server only">420 ms</Property>
 *   </Properties>
 */
export function Properties({ columns = 2, className, children }: { columns?: 1 | 2; className?: string; children: React.ReactNode }) {
  return <dl className={cn('grid gap-x-8', columns === 2 && 'md:grid-cols-2', className)}>{children}</dl>
}

export function Property({
  icon: Icon,
  label,
  hint,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  /** A quiet note after the value: where it came from, what it means. */
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-9 items-center gap-3 text-sm">
      <dt className="flex w-44 shrink-0 items-center gap-2 text-foreground-secondary">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
      </dt>
      <dd className="flex min-w-0 items-center gap-2">
        {children}
        {hint && <span className="min-w-0 truncate text-xs text-muted-foreground">{hint}</span>}
      </dd>
    </div>
  )
}
