import React from 'react'
import type { BadgeTone } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

/** A tag whose tint runs to its share of the whole: a theme or a source type and its weight. */
export function SharePill({ tone, pct, children }: { tone: BadgeTone; pct: number; children: React.ReactNode }) {
  return (
    <div className={cn(`tone-${tone}`, 'relative overflow-hidden rounded-md bg-background px-3 py-1.5 inset-ring inset-ring-tone-ring')}>
      <div className="absolute inset-y-0 left-0 bg-tone transition-all" style={{ width: `${pct}%` }} />
      <div className="relative flex items-center gap-2 text-xs font-medium text-tone-fg">{children}</div>
    </div>
  )
}
