'use client'

import { useEffect, useRef } from 'react'
import { reportViewTiming, type ViewTimingSource } from '@/lib/perf/view-timing'

/**
 * Reports a tab's first data paint once: how long from mount until its main query had real data,
 * and where that data came from. A restored sessionStorage entry arrives with dataUpdatedAt 0
 * (lib/query-persist), an entry from earlier in this page load has a real timestamp, and anything
 * else waited on the network.
 */
export function useViewTiming(view: string, q: { data: unknown; dataUpdatedAt: number; isPlaceholderData?: boolean }) {
  const start = useRef<number | null>(null)
  if (start.current === null) start.current = typeof performance !== 'undefined' ? performance.now() : 0
  const initial = useRef<ViewTimingSource | null | undefined>(undefined)
  if (initial.current === undefined) {
    initial.current = q.data !== undefined && !q.isPlaceholderData ? (q.dataUpdatedAt === 0 ? 'persisted' : 'memory') : null
  }
  const done = useRef(false)
  const ready = q.data !== undefined && !q.isPlaceholderData
  useEffect(() => {
    if (done.current || !ready) return
    done.current = true
    reportViewTiming({ view, source: initial.current ?? 'network', ms: performance.now() - (start.current ?? 0) })
  }, [ready, view])
}
