'use client'

import * as React from 'react'
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { cva } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'

/*
 * The segmented look: a grey track, the chosen segment a white pill with a hairline ring and a
 * soft lift, the others grey. This file is its only definition. Three things wear it:
 *
 *   SegmentedControl        pick a value (chart type, date grain, expiry)
 *   TabsList secondary      switch views inside a view (ui/tabs)
 *   the sidebar mode switch  Browse / Agent links (layout/AppSidebar)
 *
 * Segments can be text, icon and text, or icon only (pass a title for the name). md is 32 tall to
 * sit beside md fields and buttons; sm is 28. Spec §6.
 */
export const segmentedTrackClass = 'inline-flex w-fit items-center gap-0.5 rounded-field bg-selected p-0.5'

/* Selected is data-state on (toggle group, links) or active (tabs); anything else is resting. */
export const segmentedItem = cva(
  [
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-ui whitespace-nowrap',
    'text-foreground-secondary transition-[color,background-color,box-shadow] duration-150 hover:text-foreground',
    '[&_svg]:shrink-0 [&_svg]:text-muted-foreground hover:[&_svg]:text-foreground',
    'data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-control data-[state=on]:[&_svg]:text-foreground',
    'data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-control data-[state=active]:[&_svg]:text-foreground',
    'disabled:pointer-events-none disabled:opacity-50',
    // Icon only: a square segment.
    //
    // The test is that the svg is the segment's only ELEMENT child, which is as close as CSS gets
    // to "has no label": `:only-child` cannot see text nodes. So a segment written as
    // `<Tab><Icon />Chat</Tab>` still matches and collapses to px-0 with its word touching the next
    // segment. Wrap every label in a span, or leave the icon out, or this fires on a labelled tab.
    'has-[>svg:only-child]:aspect-square has-[>svg:only-child]:px-0',
  ],
  {
    variants: {
      size: {
        sm: 'h-7 px-2 text-xm [&_svg]:size-4',
        md: 'h-8 px-2.5 text-sm [&_svg]:size-4',
      },
    },
    defaultVariants: { size: 'md' },
  },
)

export interface SegmentedOption<T extends string> {
  value: T
  label?: React.ReactNode
  icon?: React.ComponentType<{ className?: string }>
  /** Accessible name and tooltip, needed when the option is icon-only. */
  title?: string
  /** A count after the label, drawn like a tab's count. Omit for none; 0 is shown. */
  count?: number
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
  disabled,
  className,
}: {
  value: T
  options: SegmentedOption<T>[]
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  /** Locks the choice, e.g. while a change it triggered is in flight. */
  disabled?: boolean
  className?: string
}) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      disabled={disabled}
      className={cn(segmentedTrackClass, disabled && 'opacity-50', className)}
    >
      {options.map(({ value: v, label, icon: Icon, title, count }) => (
        <ToggleGroupPrimitive.Item
          key={v}
          value={v}
          title={title ?? (typeof label === 'string' ? label : undefined)}
          aria-label={title ?? (typeof label === 'string' ? label : undefined)}
          className={segmentedItem({ size })}
        >
          {Icon && <Icon />}
          {label != null && <span className="inline-flex items-center gap-1.5">{label}</span>}
          {count !== undefined && <Badge size="sm">{count.toLocaleString()}</Badge>}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  )
}
