'use client'

import React, { useMemo } from 'react'
import { DonutCard, type DonutSlice } from './DonutCard'
import { BOT_COLOR, HUMAN_COLOR } from './AITrafficChart'

interface HumanVsAIChartProps {
  data: { botVisits: number; humanVisits: number }
}

export function HumanVsAIChart({ data }: HumanVsAIChartProps) {
  const total = data.botVisits + data.humanVisits
  const slices = useMemo<DonutSlice[]>(() => {
    if (total === 0) return []
    return [
      { name: 'Bot Visits', value: data.botVisits, percentage: (data.botVisits / total) * 100, color: BOT_COLOR },
      { name: 'Human Visits', value: data.humanVisits, percentage: (data.humanVisits / total) * 100, color: HUMAN_COLOR },
    ]
  }, [data, total])

  return (
    <DonutCard
      title="Human vs AI Visits"
      hint="Machines versus people. Bot visits are AI systems reading your content; human visits are real people who clicked through from an AI answer."
      description="Distribution of bot and human traffic"
      slices={slices}
      total={total}
      totalLabel="Total Visits"
      emptyTitle="No visits in this period"
    />
  )
}
