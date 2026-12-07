'use client'

import { useState, type ButtonHTMLAttributes } from 'react'
import { CheckIcon } from '@heroicons/react/24/outline'
import type { BadgeTone } from '@/components/ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** The colours an option (a select value, a tag) can take: one list, so editors offer only what renders. */
const OPTION_COLORS = ['gray', 'slate', 'red', 'amber', 'green', 'teal', 'blue', 'purple'] as const

/** The badge tone each stored option colour renders in. */
export const OPTION_TONE: Record<string, BadgeTone> = {
  gray: 'gray', slate: 'gray', red: 'red', amber: 'amber', green: 'green', teal: 'cyan', blue: 'blue', purple: 'purple',
}

/**
 * The colour a new option gets: the next one along the palette by position, so the first few are
 * distinguishable without opening a picker, and the same list built twice looks the same.
 */
export function nextOptionColor(existing: number): string {
  return OPTION_COLORS[existing % OPTION_COLORS.length]
}

function Swatch({ color, className, ...props }: { color: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        `tone-${OPTION_TONE[color] ?? 'gray'}`,
        'flex shrink-0 items-center justify-center rounded-md bg-tone text-tone-fg inset-ring inset-ring-tone-ring',
        className,
      )}
      {...props}
    />
  )
}

export function ColorPicker({ color, onPick }: { color: string; onPick: (c: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Swatch color={color} className="size-6" aria-label="Colour" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div className="grid grid-cols-4 gap-1.5">
          {OPTION_COLORS.map((c) => (
            <Swatch key={c} color={c} className="size-8" onClick={() => { onPick(c); setOpen(false) }} aria-label={c}>
              {c === color && <CheckIcon className="size-4" />}
            </Swatch>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
