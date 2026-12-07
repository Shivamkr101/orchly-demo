'use client'

import * as React from 'react'

import { seriesColor, seriesColorFor } from '@/lib/theme/palette'

/*
 * Colour by identity, never by position in the selection.
 *
 * Two cases, one hook:
 *
 *   a FIXED list of series (a chart's metrics)   -> the slot is the key's index in that list, so a
 *                                                   metric is the same colour in every combination
 *   an OPEN list (brands, domains, products)     -> the key takes a slot the first time it is
 *                                                   plotted and keeps it for as long as it is; a
 *                                                   slot is only reused once its series is off the
 *                                                   chart, so switching one series off never
 *                                                   repaints the others
 *
 * Either way the first series is blue.
 */
export function useSeriesColors(selected: readonly string[], allKeys?: readonly string[]) {
  // The slots handed out so far, kept across renders so a series does not change colour mid-session.
  const held = React.useRef(new Map<string, number>())
  const key = selected.join('|')

  return React.useMemo(() => {
    if (allKeys?.length) {
      return (k: string) => seriesColorFor(k, allKeys)
    }
    const map = held.current
    // Release the slots of series no longer plotted, then fill the lowest free slot for new ones.
    for (const k of [...map.keys()]) if (!selected.includes(k)) map.delete(k)
    const taken = new Set(map.values())
    for (const k of selected) {
      if (map.has(k)) continue
      let slot = 0
      while (taken.has(slot)) slot += 1
      map.set(k, slot)
      taken.add(slot)
    }
    return (k: string) => seriesColor(map.get(k) ?? selected.length)
  }, [key, allKeys?.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
}
