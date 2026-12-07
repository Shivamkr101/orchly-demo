import * as React from 'react'

import { cn } from '@/lib/utils'
import { Delta } from '@/components/ui/delta'

/*
 * A percentage as a ring, optionally with the number and its change beside it. The ring is the
 * interactive blue (progress is state) on the progress track.
 */
interface CircularProgressProps {
  /** 0 to 100. */
  value: number
  /** Diameter in px. */
  size?: number
  strokeWidth?: number
  className?: string
  showLabel?: boolean
  /** Change in percentage points, shown as a delta badge. */
  change?: number | null
  /** Paint the ring red, e.g. a quota at 75% or more. */
  danger?: boolean
  /** Paint the ring amber, e.g. a quota nearly used. Danger wins when both are set. */
  warning?: boolean
}

export function CircularProgress({
  value,
  size = 20,
  strokeWidth = 2.5,
  className,
  showLabel = true,
  change,
  danger = false,
  warning = false,
}: CircularProgressProps) {
  const radius = (size - strokeWidth) / 2
  const circumference = radius * 2 * Math.PI
  const offset = circumference - (Math.min(Math.max(value, 0), 100) / 100) * circumference

  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <svg width={size} height={size} className="shrink-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={strokeWidth} className="stroke-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className={cn(
            danger ? 'stroke-destructive' : warning ? 'stroke-(--tone-amber-solid)' : 'stroke-interactive',
            'transition-[stroke-dashoffset] duration-300',
          )}
        />
      </svg>
      {showLabel && (
        <>
          <span className="text-sm tabular-nums text-foreground">{Math.round(value)}%</span>
          <Delta value={change} suffix="%" decimals={0} />
        </>
      )}
    </span>
  )
}
