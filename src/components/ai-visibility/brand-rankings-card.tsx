'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { SegmentedControl } from '@/components/ui/segmented'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBrandRankings } from '@/hooks/useAIVisibilityData'
import { useSampleMode } from '@/lib/edition/sample'
import { platformLogo, platformName } from '@/lib/platforms'
import type { RankingCell, RankingDimension } from '@/lib/ai-visibility/brand-rankings'

/*
 * What the brand-ranking cards share (Top Visible Brands, Performance Matrix): the dimension tabs, the
 * metric dropdown, what each metric means, and the state and data behind them. Both cards read the
 * one brand-rankings payload, so on a page showing both, a dimension is fetched once.
 *
 * Position and sentiment are averages over the answers that named a brand, so they are only shown for a
 * brand in at least MIN_VISIBILITY of a group's answers: a brand named once, first, would otherwise
 * read as the leader over one named first in most answers.
 */

export type RankingMetric = 'visibility' | 'shareOfVoice' | 'position' | 'sentiment'

export const MIN_VISIBILITY = 5

export const DIMENSION_LABEL: Record<RankingDimension, string> = { topic: 'Topic', platform: 'Platform', prompt: 'Prompt' }

export const METRICS: Record<RankingMetric, {
  label: string
  value: (c: RankingCell) => number | null
  change: (c: RankingCell) => number | null
  format: (v: number) => string
  /** Sort direction: -1 puts the largest first. */
  order: 1 | -1
  floor: boolean
}> = {
  visibility: { label: 'Visibility', value: (c) => c.visibility, change: (c) => c.visibilityChange, format: (v) => `${v.toFixed(1)}%`, order: -1, floor: false },
  shareOfVoice: { label: 'Share of Voice', value: (c) => c.shareOfVoice, change: (c) => c.shareOfVoiceChange, format: (v) => (v > 0 && v < 0.1 ? '<0.1%' : `${v.toFixed(1)}%`), order: -1, floor: false },
  position: { label: 'Position', value: (c) => c.position, change: (c) => c.positionChange, format: (v) => `#${v.toFixed(1)}`, order: 1, floor: true },
  sentiment: { label: 'Sentiment', value: (c) => c.sentiment, change: (c) => c.sentimentChange, format: (v) => v.toFixed(0), order: -1, floor: true },
}

/** The metric's value for a cell, or null where there is none or too few answers to trust it. */
export function metricValue(metric: RankingMetric, c: RankingCell | undefined): number | null {
  if (!c) return null
  const m = METRICS[metric]
  if (m.floor && c.visibility < MIN_VISIBILITY) return null
  return m.value(c)
}

/** A topic, platform or prompt as a row or column label. */
export function GroupLabel({ dimension, name }: { dimension: RankingDimension; name: string }) {
  if (dimension === 'platform') {
    return (
      <span className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={platformLogo(name)} alt="" className="size-4 shrink-0" />
        <span className="truncate">{platformName(name)}</span>
      </span>
    )
  }
  return <span className="block max-w-80 truncate" title={name}>{name}</span>
}

export interface RankingFilters {
  workspaceId: string | null | undefined
  selectedTopic: string | null
  selectedDateRange: string
  customDateRange?: { from?: Date; to?: Date }
  selectedPlatform: string
}

/** Which data a card reads, and which metrics it offers. */
export interface RankingSource {
  source?: 'ai' | 'shopping'
  /** The metrics in the dropdown, in order. Default: all four. */
  metrics?: RankingMetric[]
  /** Sample answers whether or not sample mode is on (a preview behind a setup card). */
  sampleOnly?: boolean
}

/** Dimension, metric and page state, and the payload for them. */
export function useRankingsCard(f: RankingFilters, defaultDimension: RankingDimension = 'platform', src: RankingSource = {}) {
  const [dimension, setDimension] = useState<RankingDimension>(defaultDimension)
  const [metric, setMetric] = useState<RankingMetric>('visibility')
  const [page, setPage] = useState(1)
  const sampleMode = useSampleMode()

  const query = useBrandRankings(dimension, f.selectedTopic, f.workspaceId || null, f.selectedDateRange, f.selectedPlatform, f.customDateRange, src.source, src.sampleOnly)
  const offered = src.metrics ?? (Object.keys(METRICS) as RankingMetric[])
  const data = query.data

  const customKey = `${f.customDateRange?.from?.getTime() ?? ''}-${f.customDateRange?.to?.getTime() ?? ''}`
  useEffect(() => { setPage(1) }, [dimension, metric, f.selectedTopic, f.selectedDateRange, f.selectedPlatform, customKey])

  // A metric is offered only when the payload carries it (sample answers carry no sentiment or share of voice),
  // so the dropdown greys it out, with the reason on hover, instead of drawing a blank column.
  const available = useMemo(() => {
    if (!data) return new Set(offered)
    return new Set(offered.filter((k) => data.rows.some((r) => Object.values(r.cells).some((c) => METRICS[k].value(c) != null))))
  }, [data, offered])
  const activeMetric: RankingMetric = available.has(metric) ? metric : 'visibility'

  const unavailableReason = sampleMode ? 'Not in the sample data' : 'No data for this range'

  // The previous filter's rankings stay on screen, dimmed, while the new ones load.
  const refreshing = !!query.isFetching && !!query.isPlaceholderData
  return { dimension, setDimension, metric: activeMetric, setMetric, offered, available, unavailableReason, page, setPage, data, isLoading: query.isLoading, refreshing }
}

/** The two header controls: which rows (tabs) and which figure (dropdown). */
export function RankingControls({
  dimension, setDimension, metric, setMetric, offered, available, unavailableReason,
}: Pick<ReturnType<typeof useRankingsCard>, 'dimension' | 'setDimension' | 'metric' | 'setMetric' | 'offered' | 'available' | 'unavailableReason'>) {
  return (
    <>
      <SegmentedControl
        size="sm"
        value={dimension}
        onChange={setDimension}
        options={(['platform', 'topic', 'prompt'] as const).map((d) => ({ value: d, label: DIMENSION_LABEL[d] }))}
      />
      <Select value={metric} onValueChange={(v) => setMetric(v as RankingMetric)}>
        <SelectTrigger size="sm" className="w-40 whitespace-nowrap">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {offered.map((k) => available.has(k) ? (
            <SelectItem key={k} value={k}>{METRICS[k].label}</SelectItem>
          ) : (
            // A disabled item takes no pointer events, so the wrapper is what hovers.
            <Tooltip key={k}>
              <TooltipTrigger asChild>
                <div><SelectItem value={k} disabled>{METRICS[k].label}</SelectItem></div>
              </TooltipTrigger>
              <TooltipContent side="right">{unavailableReason}</TooltipContent>
            </Tooltip>
          ))}
        </SelectContent>
      </Select>
    </>
  )
}
