'use client'
import { ChartBarIcon, FaceSmileIcon, TrophyIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { BarChart } from '@/components/ui/charts/cartesian'
import { OTHER_COLOR, seriesColor } from '@/lib/theme/palette'
import { faviconAxisTick } from '@/components/ui/charts/theme'
import { EmptyState } from '@/components/ui/empty-state'
import { SegmentedControl } from '@/components/ui/segmented'
import { InfoTip } from '@/components/ui/info-tip'
import { platformColor, platformLogo, platformName } from '@/lib/platforms'

type MetricType = 'visibility' | 'sentiment' | 'position'

interface ModelData {
  totalExecutions: number
  mentionCount: number
  mentionRate: number
  avgVisibilityScore: number
  avgRank: number | null
  avgSentiment: number | null
}

interface PlatformVisibilityTableProps {
  data: Record<string, ModelData>
  previousPeriodData?: Record<string, ModelData>
}

const METRICS: Record<MetricType, { description: string }> = {
  visibility: { description: 'Brand visibility score across AI platforms' },
  sentiment: { description: 'Average sentiment score for your brand mentions' },
  position: { description: 'Average ranking position in AI responses' },
}

export function PlatformVisibilityTable({ data, previousPeriodData }: PlatformVisibilityTableProps) {
  const [selectedMetric, setSelectedMetric] = useState<MetricType>('visibility')

  // Process chart data for grouped bars - memoized for performance
  const chartData = useMemo(() => {
    const result = Object.entries(data).map(([model, stats]) => {
      const prev = previousPeriodData?.[model]
      
      // Get current and previous values based on selected metric
      let currentValue = 0
      let previousValue = 0
      
      if (selectedMetric === 'visibility') {
        currentValue = stats?.avgVisibilityScore || 0
        previousValue = prev?.avgVisibilityScore || 0
      } else if (selectedMetric === 'sentiment') {
        // Sentiment is already a 0-100 score (positive 100, neutral 50, negative 0, averaged)
        currentValue = stats?.avgSentiment ?? 0
        previousValue = prev?.avgSentiment ?? 0
      } else { // position - invert so lower is better (higher bar)
        // Convert position to a "score" where lower position = higher value
        // Max position of 10, so score = (10 - position) * 10
        const currentRank = stats?.avgRank
        const prevRank = prev?.avgRank
        currentValue = (currentRank !== null && currentRank !== undefined) ? Math.max(0, (10 - currentRank) * 10) : 0
        previousValue = (prevRank !== null && prevRank !== undefined) ? Math.max(0, (10 - prevRank) * 10) : 0
      }

      return {
        platform: model,
        name: platformName(model),
        logo: platformLogo(model),
        // Two decimals at most, so a bar label never prints a long float
        current: Math.round(currentValue * 100) / 100,
        previous: Math.round(previousValue * 100) / 100,
        // Store raw values for tooltip
        rawCurrent: selectedMetric === 'visibility' 
          ? stats?.avgVisibilityScore
          : selectedMetric === 'sentiment'
          ? stats?.avgSentiment
          : stats?.avgRank,
        rawPrevious: selectedMetric === 'visibility'
          ? prev?.avgVisibilityScore
          : selectedMetric === 'sentiment'
          ? prev?.avgSentiment
          : prev?.avgRank
      }
    })

    // Sort by current value (descending)
    return result.sort((a, b) => b.current - a.current)
  }, [data, previousPeriodData, selectedMetric])

  const labelFor = (raw: number | null | undefined) =>
    selectedMetric === 'visibility'
      ? `${raw?.toFixed(1)}%`
      : raw === null || raw === undefined
        ? 'N/A'
        : selectedMetric === 'sentiment' ? raw.toFixed(1) : `#${raw.toFixed(1)}`

  return (
    <div className="h-125">
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader
        actions={
          <SegmentedControl
            size="sm"
            value={selectedMetric}
            onChange={setSelectedMetric}
            options={[
              { value: 'visibility', icon: ChartBarIcon, title: 'Visibility' },
              { value: 'sentiment', icon: FaceSmileIcon, title: 'Sentiment' },
              { value: 'position', icon: TrophyIcon, title: 'Position' },
            ]}
          />
        }
      >
        <CardTitle
          info={
            <InfoTip title="Platform-wise Brand Metrics">
              Compare your brand&apos;s performance across different AI platforms like ChatGPT, Gemini, Perplexity, and Claude.
            </InfoTip>
          }
        >
          Platform-wise Brand Metrics
        </CardTitle>
        <CardDescription>{METRICS[selectedMetric].description}</CardDescription>
      </CardHeader>
      <CardContent className="min-h-0 flex-1">
        {chartData.length > 0 ? (
          /* Each platform in its own brand colour (lib/platforms), the previous period a lighter
             step of the same colour, so hue says which platform and shade says which period. */
          <BarChart
            className="h-full"
            data={chartData}
            xKey="name"
            allTicks
            xHeight={60}
            xTick={faviconAxisTick((name) => ({ favicon: chartData.find((p) => p.name === name)?.logo }), chartData.length)}
            series={[
              { key: 'previous', label: 'Previous period', color: OTHER_COLOR },
              { key: 'current', label: 'Current period', color: seriesColor(0) },
            ]}
            barColor={(row, _i, key) => (key === 'current'
              ? platformColor(row.platform)
              : `color-mix(in oklab, ${platformColor(row.platform)} 30%, var(--background))`)}
            yDomain={[0, 100]}
            valueLabels={{ series: 'current', format: (row) => labelFor(row.rawCurrent) }}
            tooltipValue={(key, row) => labelFor(key === 'current' ? row.rawCurrent : row.rawPrevious)}
            legend
            label="Brand metrics by AI platform, this period against the previous one"
          />
        ) : (
          <EmptyState
            variant="section"
            icon={ChartBarIcon}
            title="No data for this period"
            className="h-full"
          />
        )}
      </CardContent>
    </Card>
    </div>
  )
}
