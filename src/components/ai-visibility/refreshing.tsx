'use client'

import React from 'react'
import { cn } from '@/lib/utils'

/**
 * The "updating" cue for a card whose filter changed: the previous numbers stay on screen, dimmed,
 * until the new ones land (`isFetching && isPlaceholderData`). Tables use DataTable's `refreshing`.
 */
export function Refreshing({ active, className, children }: { active?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <div aria-busy={active || undefined} className={cn('transition-opacity duration-200', active && 'pointer-events-none opacity-60', className)}>
      {children}
    </div>
  )
}
