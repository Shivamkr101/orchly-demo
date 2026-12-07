'use client'
import { FunnelIcon, PlusIcon } from '@heroicons/react/24/outline'
import * as React from 'react'

import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button, type ButtonProps } from '@/components/ui/button'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/**
 * The filter primitives every page builds on: the trigger, the popover, the panel and the applied-filter chips.
 */

/**
 * The trigger for any filter popover: a bordered button like every other toolbar control (Columns,
 * Export), carrying the count once something is applied so a filter left on is never invisible.
 */
const FilterButton = React.forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'variant' | 'children'> & { count?: number; label?: React.ReactNode }
>(({ count = 0, label = 'Filter', ...props }, ref) => (
  <Button ref={ref} variant="secondary" {...props}>
    <FunnelIcon />
    {label}
    {count > 0 && <Badge size="sm" className="tabular-nums">{count}</Badge>}
  </Button>
))
FilterButton.displayName = 'FilterButton'

/** FilterButton and the popover it opens. `className` sizes the popover; the body is the children. */
export function FilterPopover({
  count, label, size, align = 'end', open, onOpenChange, className, padding = 'none', autoFocus = true, children,
}: {
  count?: number
  label?: React.ReactNode
  size?: ButtonProps['size']
  align?: 'start' | 'end'
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
  padding?: 'none' | 'md' | 'menu'
  /** False keeps focus off the first control when the popover opens (a list to scan, not a form). */
  autoFocus?: boolean
  children: React.ReactNode
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <FilterButton count={count} label={label} size={size} />
      </PopoverTrigger>
      <PopoverContent
        align={align}
        padding={padding}
        className={cn('w-90 max-w-[calc(100vw-2rem)]', className)}
        onOpenAutoFocus={autoFocus ? undefined : (e) => e.preventDefault()}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

/** The footer every filter popover ends with: its own actions on the left, Clear all on the right. */
function FilterFooter({ actions, onClearAll }: { actions?: React.ReactNode; onClearAll?: () => void }) {
  if (!actions && !onClearAll) return null
  return (
    <div className="mt-auto flex items-center gap-1 border-t border-border p-1">
      {actions}
      {onClearAll && (
        <Button variant="ghost" size="xs" className="ml-auto" onClick={onClearAll}>Clear all</Button>
      )}
    </div>
  )
}

/**
 * The body of a condition-builder popover: the rows (or a one-row form), an optional empty line,
 * and the shared footer. Use inside FilterPopover.
 */
export function FilterPanel({
  children, empty, actions, onClearAll,
}: {
  children?: React.ReactNode
  /** Shown instead of the rows when there are none. */
  empty?: React.ReactNode
  /** Footer, left: usually an "Add filter" ghost button. */
  actions?: React.ReactNode
  /** Footer, right: shown only when passed, so pass it only while something is applied. */
  onClearAll?: () => void
}) {
  const hasRows = React.Children.toArray(children).length > 0
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-2 p-3">
        {hasRows ? children : empty && <p className="text-sm text-foreground-secondary">{empty}</p>}
      </div>
      <FilterFooter actions={actions} onClearAll={onClearAll} />
    </div>
  )
}

/** "Add filter", the ghost button a condition builder's footer leads with. */
export function AddFilterButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" size="xs" onClick={onClick} disabled={disabled}><PlusIcon />Add filter</Button>
  )
}

/**
 * One applied filter: the sidebar's grey, control height, the field (and operator) muted, the value
 * in full weight, and a remove cross.
 */
function FilterChip({
  field, op, value, icon, onRemove, removeLabel,
}: {
  field?: React.ReactNode
  op?: React.ReactNode
  value?: React.ReactNode
  /** Leading marks, such as the logos of the sources a filter applies to. */
  icon?: React.ReactNode
  onRemove: () => void
  removeLabel?: string
}) {
  return (
    <Badge variant="subtle" size="xl" onRemove={onRemove} removeLabel={removeLabel ?? 'Remove filter'}>
      {icon}
      {field != null && <span className="text-foreground-secondary">{field}</span>}
      {op != null && <span className="text-foreground-secondary">{op}</span>}
      {value != null && <span className="truncate">{value}</span>}
    </Badge>
  )
}

export interface FilterChipItem {
  key: string
  field?: React.ReactNode
  op?: React.ReactNode
  value?: React.ReactNode
  icon?: React.ReactNode
  onRemove: () => void
  removeLabel?: string
}

/**
 * The row of applied filters, for under a toolbar (or beside the Filter button). Renders nothing
 * when empty. `lead` is a muted word before the chips, such as "Any of" when they join with or.
 */
export function FilterChips({
  chips, onClearAll, lead, className,
}: {
  chips: FilterChipItem[]
  onClearAll?: () => void
  lead?: React.ReactNode
  className?: string
}) {
  if (!chips.length) return null
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {lead && <span className="text-sm text-foreground-secondary">{lead}</span>}
      {chips.map(({ key, ...c }) => <FilterChip key={key} {...c} />)}
      {onClearAll && <Button variant="ghost" size="xs" onClick={onClearAll}>Clear all</Button>}
    </div>
  )
}
