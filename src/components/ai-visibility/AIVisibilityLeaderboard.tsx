'use client'
import { TableCellsIcon, ChartBarIcon, TrophyIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Delta } from '@/components/ui/delta'
import { EmptyState } from '@/components/ui/empty-state'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getBrandFavicon } from '@/lib/favicon'
import { SegmentedControl } from '@/components/ui/segmented'
import { EntityBarChart } from '@/components/ui/charts/entity-charts'
import { InfoTip } from '@/components/ui/info-tip'

/** One brand of the analytics payload's competitors list (the own brand included). */
export interface LeaderboardBrand {
  competitorName: string
  domain?: string | null
  totalMentions?: number
  avgRank: number | null
  avgSentiment: number | null
  avgVisibilityScore?: number
  shareOfVoice?: number
  isPrimaryBrand?: boolean
}

interface AIVisibilityLeaderboardProps {
  data: LeaderboardBrand[]
  primaryBrand?: string
  /** The previous period's rows, for the change beside each number. */
  previousPeriodData?: LeaderboardBrand[]
}

export function AIVisibilityLeaderboard({ data, primaryBrand, previousPeriodData }: AIVisibilityLeaderboardProps) {
  const [selectedMetric, setSelectedMetric] = useState<'visibility' | 'position' | 'sov'>('visibility')
  // The table is the default read: the numbers are the answer, the chart is their shape.
  const [viewType, setViewType] = useState<'table' | 'chart'>('table')

  const leaderboardData = useMemo(() => {
    const sorted = [...data].sort((a, b) => {
      if (selectedMetric === 'visibility') {
        return (b.avgVisibilityScore || 0) - (a.avgVisibilityScore || 0)
      } else if (selectedMetric === 'sov') {
        return (b.shareOfVoice || 0) - (a.shareOfVoice || 0)
      } else {
        return (a.avgRank ?? 0) - (b.avgRank ?? 0)
      }
    })

    const previousMetrics = new Map<string, { visibility: number; sentiment: number; rank: number }>()
    if (previousPeriodData && previousPeriodData.length > 0) {
      previousPeriodData.forEach(item => {
        previousMetrics.set(item.competitorName, {
          visibility: item.avgVisibilityScore || 0,
          sentiment: item.avgSentiment || 0,
          rank: item.avgRank ?? 0
        })
      })
    }

    // Every brand is listed; the card scrolls when they do not fit.
    return sorted.map((item) => {
      const actualRank = sorted.findIndex(s => s.competitorName === item.competitorName) + 1
      const currentVisibility = item.avgVisibilityScore || 0
      const previous = previousMetrics.get(item.competitorName)
      
      let visibilityChange: number | null = null
      let sentimentChange: number | null = null
      let positionChange: number | null = null

      if (previous) {
        if (previous.visibility > 0) {
          visibilityChange = ((currentVisibility - previous.visibility) / previous.visibility) * 100
        }
        if (previous.sentiment !== 0 && item.avgSentiment !== null) {
          sentimentChange = ((item.avgSentiment - previous.sentiment) / Math.abs(previous.sentiment)) * 100
        }
        // A lower position is better, so its change is reversed.
        if (previous.rank > 0) {
          positionChange = ((previous.rank - (item.avgRank ?? 0)) / previous.rank) * 100
        }
      }

      return {
        ...item,
        rank: actualRank,
        visibility: currentVisibility,
        // isPrimaryBrand from the API, falling back to a name match
        isPrimaryBrand: item.isPrimaryBrand || item.competitorName === primaryBrand,
        visibilityChange,
        sentimentChange,
        positionChange
      }
    })
  }, [data, primaryBrand, previousPeriodData, selectedMetric])

  const valueOf = (brand: typeof leaderboardData[number]) =>
    selectedMetric === 'visibility' ? (brand.visibility ?? 0) : selectedMetric === 'sov' ? (brand.shareOfVoice ?? 0) : (brand.avgRank ?? 0)
  const empty = (
    <EmptyState
      variant="section"
      icon={TrophyIcon}
      title="No data for this period"
    />
  )

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader
        tight
        actions={
          <>
            <Select value={selectedMetric} onValueChange={(value: 'visibility' | 'position' | 'sov') => setSelectedMetric(value)}>
              <SelectTrigger size="sm" className="w-28">
                <SelectValue />
              </SelectTrigger>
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
        <CardTitle
          info={
            <InfoTip title="Leaderboard">
              Rankings of your brand against competitors based on AI visibility, average position, or share of voice.
            </InfoTip>
          }
        >
          Leaderboard
        </CardTitle>
        <CardDescription>Rank vs. competitors</CardDescription>
      </CardHeader>
      {viewType === 'table' ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12.5">#</TableHead>
                <TableHead>Brand</TableHead>
                <TableHead className="text-right">
                  {selectedMetric === 'visibility' ? 'Visibility' : selectedMetric === 'sov' ? 'SOV %' : 'Position'}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leaderboardData.length > 0 ? (
                leaderboardData.map((brand) => {
                  const change = selectedMetric === 'visibility' ? brand.visibilityChange : selectedMetric === 'sov' ? null : brand.positionChange
                  const value = valueOf(brand)
                  return (
                    // The own brand's row reads as selected.
                    <TableRow key={`${brand.competitorName}-${selectedMetric}`} data-state={brand.isPrimaryBrand ? 'selected' : undefined}>
                      <TableCell className="text-center text-xs">
                        {brand.isPrimaryBrand
                          ? <Badge tone="blue" variant="solid">{brand.rank}</Badge>
                          : <span className="text-foreground-secondary">{brand.rank}</span>}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={getBrandFavicon(brand.competitorName, brand.domain)}
                            alt=""
                            width={20}
                            height={20}
                            className="rounded-sm"
                            onError={(e) => { e.currentTarget.src = '/provider-logos/default.svg' }}
                          />
                          <span className="text-sm text-foreground">{brand.competitorName}</span>
                          {brand.isPrimaryBrand && <Badge tone="blue" variant="solid" size="sm">You</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <span className="text-sm tabular-nums text-foreground">
                            {selectedMetric === 'visibility' || selectedMetric === 'sov'
                              ? `${(value || 0).toFixed(1)}%`
                              : value > 0 ? `#${value.toFixed(1)}` : '-'}
                          </span>
                          <Delta value={change == null ? null : Math.round(change)} suffix="%" />
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={3}>{empty}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-x-auto px-2 pt-3 pb-1">
          {leaderboardData.length > 0 ? (
            <div className="h-full" style={{ minWidth: leaderboardData.length > 6 ? `${leaderboardData.length * 72}px` : '100%' }}>
              <EntityBarChart
                className="h-full"
                format={selectedMetric === 'position' ? 'position' : 'percent'}
                yDomain={[selectedMetric === 'position' ? 1 : 0, selectedMetric === 'position' ? 'auto' : 100]}
                tooltipLabel={selectedMetric === 'visibility' ? 'Visibility' : selectedMetric === 'sov' ? 'SOV' : 'Position'}
                label="AI leaderboard"
                items={leaderboardData.map((brand) => ({
                  id: brand.competitorName,
                  name: brand.competitorName,
                  icon: getBrandFavicon(brand.competitorName, brand.domain),
                  isOwn: brand.isPrimaryBrand,
                  value: valueOf(brand),
                }))}
              />
            </div>
          ) : empty}
        </div>
      )}
    </Card>
  )
}
