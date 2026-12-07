'use client'

import React, { useMemo } from 'react'
import { botTypeStyle } from '@/lib/ai-traffic/bot-types'
import { DonutCard, type DonutSlice } from './DonutCard'

interface BotTypePieChartProps {
  data: { botType: string; count: number; percentage: number }[]
  /** Visits from bots faking their name, already left out of `data`. */
  spoofedVisits?: number
}

/*
 * Every raw value resolves through the shared bot-type map, so a slice, its legend entry and the
 * matching tag in the traffic log agree. Values that resolve to the same type (an old stored name
 * and its current category) merge into one slice rather than showing twice.
 */
export function BotTypePieChart({ data, spoofedVisits = 0 }: BotTypePieChartProps) {
  const slices = useMemo<DonutSlice[]>(() => {
    const byType = new Map<string, DonutSlice>()
    for (const item of data) {
      const style = botTypeStyle(item.botType)
      const slice = byType.get(style.label)
      if (slice) {
        slice.value += item.count
        slice.percentage = (slice.percentage ?? 0) + item.percentage
      } else {
        byType.set(style.label, { name: style.label, value: item.count, percentage: item.percentage, color: style.color })
      }
    }
    return [...byType.values()].sort((x, y) => y.value - x.value)
  }, [data])

  const total = useMemo(() => data.reduce((sum, item) => sum + item.count, 0), [data])

  return (
    <DonutCard
      title="Bot Types"
      hint="What the bots visiting your site came for: answering a live question, indexing for AI or classic search, or gathering training data. Requests that use a bot's name from an address its company does not own are fakes and are left out."
      description={spoofedVisits > 0
        ? `${spoofedVisits.toLocaleString()} fake bot ${spoofedVisits === 1 ? 'visit' : 'visits'} excluded`
        : 'Distribution of AI bot types'}
      slices={slices}
      total={total}
      totalLabel="Total Bots"
      emptyTitle="No bot visits in this period"
    />
  )
}
