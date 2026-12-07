'use client'
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { DayPicker, getDefaultClassNames } from 'react-day-picker'

import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'

/*
 * Month grid (react-day-picker v9): 32px cells, radius 8, weekday letters in the secondary colour,
 * the selected day black (checked states are black), the span of a range the selected fill.
 */
type CalendarProps = React.ComponentProps<typeof DayPicker>

function Calendar({ className, classNames, showOutsideDays = false, ...props }: CalendarProps) {
  const d = getDefaultClassNames()
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      weekStartsOn={1}
      className={cn('p-0', className)}
      classNames={{
        root: cn(d.root, 'w-fit'),
        months: 'relative flex gap-6',
        month: 'flex flex-col gap-2',
        nav: 'absolute inset-x-0 top-0 flex h-7 items-center justify-between',
        button_previous: cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'z-10'),
        button_next: cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'z-10'),
        month_caption: 'flex h-7 items-center justify-center text-sm font-ui text-foreground',
        caption_label: 'text-sm',
        month_grid: 'border-collapse',
        weekdays: 'flex',
        weekday: 'flex size-8 items-center justify-center text-xs text-foreground-secondary',
        week: 'flex',
        day: 'group/day relative size-8 p-0 text-center text-sm',
        day_button: cn(
          'inline-flex size-8 items-center justify-center rounded-lg tabular-nums text-foreground transition-colors',
          'hover:bg-accent',
          'group-data-[selected]/day:bg-primary group-data-[selected]/day:text-primary-foreground',
        ),
        range_start: 'rounded-l-lg bg-selected',
        range_middle: '[&>button]:bg-transparent! [&>button]:text-foreground! bg-selected',
        range_end: 'rounded-r-lg bg-selected',
        today: '[&>button]:font-semibold',
        outside: 'text-muted-foreground',
        disabled: 'opacity-40 [&>button]:pointer-events-none',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? <ChevronLeftIcon className="size-4" /> : <ChevronRightIcon className="size-4" />,
      }}
      {...props}
    />
  )
}

export { Calendar }
