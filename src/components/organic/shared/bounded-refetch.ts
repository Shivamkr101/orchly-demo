'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'

/**
 * After the user starts a background run (an indexing inspection, a Bing sync), its results land in
 * steps over the next few minutes with no signal the browser can wait on. The returned `start`
 * refetches `queryKey` every `intervalMs`, at most `times` times, so the numbers fill in without a
 * reload and the polling always ends. Starting again restarts the count; unmounting stops it.
 */
export function useBoundedRefetch(queryKey: QueryKey, { intervalMs = 30_000, times = 10 } = {}): () => void {
  const qc = useQueryClient()
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  // Callers pass an inline array; a ref keeps `start` stable without asking them to memoize it.
  const key = useRef(queryKey)
  useEffect(() => { key.current = queryKey })

  const stop = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
  }, [])
  useEffect(() => stop, [stop])

  return useCallback(() => {
    stop()
    let n = 0
    timer.current = setInterval(() => {
      void qc.invalidateQueries({ queryKey: key.current })
      if (++n >= times) stop()
    }, intervalMs)
  }, [qc, intervalMs, times, stop])
}
