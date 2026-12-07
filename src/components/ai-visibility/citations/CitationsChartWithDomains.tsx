'use client'
import { LinkIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState, useEffect } from 'react'
import Image from 'next/image'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { format, startOfWeek, startOfMonth } from 'date-fns'
import { getFaviconUrl } from '@/lib/favicon'
import { InfoTip } from '@/components/ui/info-tip'
import { SeriesPickerChart } from '@/components/ui/charts/series-picker-chart'
import { type Grain } from '@/components/ui/charts/format'

interface DomainCitationData {
  domain: string
  totalCitations: number
  usedPercentage: number
  dailyData: Array<{ date: string; citations: number }>
}

interface CitationsChartWithDomainsProps {
  data: DomainCitationData[]
  loading?: boolean
}

type TimeAggregation = Grain

type ChartRow = { date: string } & Record<string, string | number>

export function CitationsChartWithDomains({ data, loading }: CitationsChartWithDomainsProps) {
  const [selectedDomains, setSelectedDomains] = useState<string[]>([])
  const [timeAggregation, setTimeAggregation] = useState<TimeAggregation>('daily')

  // The top three domains start selected; a reader's own selection survives new data.
  useEffect(() => {
    if (data.length > 0 && selectedDomains.length === 0) {
      const top3 = data.slice(0, Math.min(3, data.length)).map(d => d.domain)
      setSelectedDomains(top3)
    } else if (data.length === 0 && selectedDomains.length > 0) {
      setSelectedDomains([])
    }
  }, [data.length]) // eslint-disable-line react-hooks/exhaustive-deps -- keyed on the row count so a manual selection is kept

  // One row per date with a value per selected domain; a week or month shows the daily average.
  const aggregatedChartData = useMemo((): ChartRow[] => {
    if (data.length === 0 || selectedDomains.length === 0) return []

    const byDate = new Map<string, Record<string, number>>()
    selectedDomains.forEach((domainName) => {
      data.find((d) => d.domain === domainName)?.dailyData?.forEach(({ date, citations }) => {
        if (!byDate.has(date)) byDate.set(date, {})
        byDate.get(date)![domainName] = citations || 0
      })
    })
    byDate.forEach((point) => selectedDomains.forEach((domain) => { if (point[domain] === undefined) point[domain] = 0 }))

    // Dates arrive as "MMM dd" and read as the current year.
    const year = new Date().getFullYear()
    const parse = (date: string) => new Date(`${date}, ${year}`)
    const daily = [...byDate.entries()].sort((a, b) => parse(a[0]).getTime() - parse(b[0]).getTime())
    if (timeAggregation === 'daily') return daily.map(([date, point]) => ({ date, ...point }))

    const buckets = new Map<string, { count: number; sums: Record<string, number> }>()
    daily.forEach(([date, point]) => {
      const d = parse(date)
      const key = timeAggregation === 'weekly' ? format(startOfWeek(d, { weekStartsOn: 1 }), 'MMM dd') : format(startOfMonth(d), 'MMM yyyy')
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = { count: 0, sums: Object.fromEntries(selectedDomains.map((domain) => [domain, 0])) }
        buckets.set(key, bucket)
      }
      bucket.count++
      for (const domain of selectedDomains) bucket.sums[domain] += point[domain] || 0
    })
    return [...buckets.entries()].map(([date, b]) => ({
      date,
      ...Object.fromEntries(selectedDomains.map((domain) => [domain, b.count > 0 ? Math.round(b.sums[domain] / b.count) : 0])),
    }))
  }, [data, selectedDomains, timeAggregation])


  if (loading) {
    return (
      <Card>
        <div className="p-card"><Skeleton className="h-100" /></div>
      </Card>
    )
  }

  if (data.length === 0) {
    return (
      <Card>
        <EmptyState
          variant="section"
          icon={LinkIcon}
          title="No data for this period"
          className="h-100"
        />
      </Card>
    )
  }

  // Limit to top 50 domains
  const displayData = data.slice(0, 50)
  const maxPercentage = Math.max(...displayData.map(d => d.usedPercentage))
  return (
    <SeriesPickerChart
      title={
        <>
          Source Usage by Domain
          <InfoTip
            title="Source Usage by Domain"
            note="A domain climbing here is one the models trust more each week. Getting your brand covered on it is usually easier than winning the answer outright."
          >
            How often AI answers cited each website over time. Pick domains on the right to plot them against each other.
          </InfoTip>
        </>
      }
      description="Citation trends for selected domains"
      grain={{ value: timeAggregation, onChange: setTimeAggregation }}
      // Citation counts add up across domains, so the bars stack into the day's total.
      stackedBars
      data={aggregatedChartData}
      format="integer"
      yLabel="Citation Count"
      tooltipSort="desc"
      empty={selectedDomains.length > 0 ? 'No data for these domains' : 'Select domains from the table to view trends'}
      nameHeader="Domain"
      valueHeader="Used"
      rows={displayData.map((d) => ({
        key: d.domain,
        label: d.domain,
        icon: <Image src={getFaviconUrl(d.domain)} alt="" width={16} height={16} className="shrink-0 rounded-sm" unoptimized />,
        value: `${d.usedPercentage}%`,
        bar: (d.usedPercentage / maxPercentage) * 100,
      }))}
      selected={selectedDomains}
      onSelectedChange={setSelectedDomains}
      max={5}
    />
  )
}
