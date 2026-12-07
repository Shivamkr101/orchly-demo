import * as React from 'react'

import { cn } from '@/lib/utils'
import type { BadgeTone } from '@/components/ui/badge'

/*
 * A linear progress bar: the grey track with a blue fill (blue is the progress colour, spec §0).
 * `value` is 0 to 100; omit it for an indeterminate bar. `tone` colours the fill when the bar is a
 * verdict (a score that is good, borderline or bad) rather than progress.
 */
export function Progress({
  value,
  size = 'md',
  tone,
  className,
  'aria-label': ariaLabel,
}: {
  value?: number
  size?: 'sm' | 'md'
  tone?: BadgeTone
  className?: string
  'aria-label'?: string
}) {
  const pct = value == null ? null : Math.max(0, Math.min(100, value))
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct ?? undefined}
      className={cn('relative w-full overflow-hidden rounded-full bg-track', size === 'sm' ? 'h-1' : 'h-1.5', className)}
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-300',
          tone ? `tone-${tone} bg-tone-solid` : 'bg-interactive',
          pct == null && 'w-1/3 animate-pulse',
        )}
        style={pct == null ? undefined : { width: `${pct}%` }}
      />
    </div>
  )
}
