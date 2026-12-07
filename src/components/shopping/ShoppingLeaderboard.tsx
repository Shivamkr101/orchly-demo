'use client'
import { TableCellsIcon, ChartBarIcon, TrophyIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState } from '@/components/ui/empty-state'
import { EntityBarChart } from '@/components/ui/charts/entity-charts'
import { getBrandFavicon } from '@/lib/favicon'
import { RankingTable } from './Widgets'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'

type Metric = 'visibility' | 'position' | 'sov'

interface Row {
  brand_id: string
  name: string
  domain?: string | null
  isOwn?: boolean
  isUnbranded?: boolean
  visibility?: number
  avg_position?: number
  share_of_voice?: number
  visibilityChange?: number | null
  sovChange?: number | null
  positionChange?: number | null
}

const VALUE_HEADER: Record<Metric, { icon: React.ComponentType<{ className?: string }>; label: string }> = {
  visibility: { icon: ChartBarIcon, label: 'Visibility' },
  sov: { icon: ChartBarIcon, label: 'SOV %' },
  position: { icon: TrophyIcon, label: 'Position' },
}

export function ShoppingLeaderboard({ data }: { data: Row[] }) {
  const [selectedMetric, setSelectedMetric] = useState<Metric>('visibility')
  const [viewType, setViewType] = useState<'table' | 'chart'>('table')

  const leaderboardData = useMemo(() => {
    const sorted = [...(data || [])].sort((a, b) => {
      if (selectedMetric === 'visibility') return (b.visibility || 0) - (a.visibility || 0)
      if (selectedMetric === 'sov') return (b.share_of_voice || 0) - (a.share_of_voice || 0)
      return (a.avg_position || 999) - (b.avg_position || 999) // position: lower is better
    })
    return sorted.map((item, i) => ({ ...item, rank: i + 1 }))
  }, [data, selectedMetric])

  const valueOf = (b: Row) =>
    selectedMetric === 'visibility' ? (b.visibility ?? 0) : selectedMetric === 'sov' ? (b.share_of_voice ?? 0) : (b.avg_position ?? 0)
  const fmt = (v: number) => (selectedMetric === 'position' ? (v > 0 ? `#${v.toFixed(1)}` : '-') : `${(v || 0).toFixed(1)}%`)
  const header = VALUE_HEADER[selectedMetric]

  return (
    <Card className="flex flex-col overflow-hidden h-full">
      <CardHeader
        tight
        divided
        actions={
          <>
            <Select value={selectedMetric} onValueChange={(v) => setSelectedMetric(v as Metric)}>
              <SelectTrigger size="sm" className="w-28"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="visibility">Visibility</SelectItem>
                <SelectItem value="position">Position</SelectItem>
                <SelectItem value="sov">SOV</SelectItem>
              </SelectContent>
            </Select>
            <SegmentedControl
              size="sm"
              value={viewType}
              onChange={setViewType}
              options={[
                { value: 'table', icon: TableCellsIcon, title: 'Table View' },
                { value: 'chart', icon: ChartBarIcon, title: 'Bar Chart View' },
              ]}
            />
          </>
        }
      >
        <CardTitle info="Rankings of your brand against competitors by shopping visibility, average position, or share of voice.">Leaderboard</CardTitle>
        <CardDescription>Rank vs. competitors</CardDescription>
      </CardHeader>
      {leaderboardData.length === 0 ? (
        <EmptyState variant="section" art="trophy" className="h-full" title="No brands ranked yet" />
      ) : viewType === 'table' ? (
        <div className="h-full overflow-auto">
          <RankingTable
            nameHeader="Brand"
            valueHeader={header.label}
            ownLabel="You"
            rows={leaderboardData.map((b) => ({
              id: `${b.brand_id}-${selectedMetric}`,
              rank: b.rank,
              name: b.name,
              domain: b.domain,
              isOwn: b.isOwn,
              muted: b.isUnbranded,
              value: fmt(valueOf(b)),
              change: selectedMetric === 'visibility' ? b.visibilityChange : selectedMetric === 'sov' ? b.sovChange : b.positionChange,
            }))}
          />
        </div>
      ) : (
        <div className="h-full overflow-x-auto px-2 pt-3 pb-1">
          {/* Wide lists scroll sideways rather than squeezing every bar to a sliver. */}
          <div className="h-full" style={{ minWidth: leaderboardData.length > 6 ? leaderboardData.length * 72 : '100%' }}>
            <EntityBarChart
              className="h-full"
              format={selectedMetric === 'position' ? 'position' : 'percent'}
              yDomain={[selectedMetric === 'position' ? 1 : 0, selectedMetric === 'position' ? 'auto' : 100]}
              tooltipLabel={header.label}
              label="Shopping leaderboard"
              items={leaderboardData.map((b) => ({
                id: b.brand_id,
                name: b.name,
                icon: getBrandFavicon(b.name, b.domain || undefined),
                isOwn: b.isOwn,
                value: valueOf(b),
              }))}
            />
          </div>
        </div>
      )}
    </Card>
  )
}
