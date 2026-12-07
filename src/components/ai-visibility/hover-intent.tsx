'use client'

import React, { useCallback, useEffect, useRef } from 'react'

/**
 * Runs `fn` after the pointer has rested on something for `delay` ms, so sweeping the mouse across a
 * table does not fire a prefetch per row. Returns the handlers to spread on the element.
 */
export function useHoverIntent(delay = 120) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  // Stable, so a memoized column list that closes over it does not rebuild every render.
  return useCallback((fn: () => void) => ({
    onMouseEnter: () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(fn, delay)
    },
    onMouseLeave: () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    },
  }), [delay])
}

/* The DateRangePicker's preset labels, mapped back to their values. */
const PRESET_BY_LABEL: Record<string, string> = {
  'Today': 'today',
  'Last 7 days': '7d',
  'Last 14 days': '14d',
  'Last 30 days': '30d',
  'Last 90 days': '90d',
  'This month': 'thisMonth',
  'Last month': 'lastMonth',
}

/**
 * Wraps a DateRangePicker so resting the pointer on one of its presets prefetches that range.
 *
 * The picker's menu renders in a portal, but React events bubble through portals to their React
 * parents, so this wrapper sees the hover without the shared picker knowing about it. The preset is
 * read from the button's label.
 */
export function PresetHoverPrefetch({ onPreset, children, delay = 120 }: {
  onPreset: (value: string) => void
  children: React.ReactNode
  delay?: number
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const last = useRef<string | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const onMouseOver = (e: React.MouseEvent) => {
    const button = (e.target as HTMLElement | null)?.closest?.('button')
    const value = button ? PRESET_BY_LABEL[(button.textContent || '').trim()] : undefined
    if (!value) { if (timer.current) clearTimeout(timer.current); last.current = null; return }
    if (value === last.current) return
    last.current = value
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => onPreset(value), delay)
  }
  return <div className="contents" onMouseOver={onMouseOver}>{children}</div>
}
