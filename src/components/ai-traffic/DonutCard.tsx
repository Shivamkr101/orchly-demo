'use client'

import React from 'react'
import { CardContent, Card, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartLegend, ChartTooltipContent } from '@/components/ui/charts/theme'
import { Donut, type DonutSlice as Slice } from '@/components/ui/charts/donut'
import { formatValue } from '@/components/ui/charts/format'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'

export interface DonutSlice extends Slice {
  percentage: number
}

/** The AI-traffic donut: slices, a total in the hole, a legend with shares, and an empty state. */
export function DonutCard({
  title, hint, description, slices, total, totalLabel, emptyTitle, loading,
}: {
  title: string
  hint: string
  /** Grey line at the right of the header. */
  description: string
  slices: DonutSlice[]
  total: number
  totalLabel: string
  emptyTitle: string
  /** The slices are still being fetched: a skeleton, never the empty state. */
  loading?: boolean
}) {
  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader actions={<span className="shrink-0 text-xs text-muted-foreground">{description}</span>}>
        <CardTitle info={hint}>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-90 flex-col justify-center">
        {loading ? (
          <Skeleton className="h-70 w-full" />
        ) : slices.length > 0 && total > 0 ? (
          <>
            <Donut
              className="h-70"
              slices={slices}
              centre={{ value: formatValue(total, 'compact'), label: totalLabel }}
              label={title}
              tooltip={
                <ChartTooltipContent
                  hideLabel
                  formatter={(v: number, _n: string, item: { payload: DonutSlice }) =>
                    `${v.toLocaleString()} (${item.payload.percentage.toFixed(1)}%)`
                  }
                />
              }
            />
            <ChartLegend
              className="mt-4 justify-center"
              items={slices.map((sl) => ({ key: sl.name, label: sl.name, color: sl.color, share: sl.percentage }))}
            />
          </>
        ) : (
          <EmptyState variant="section" art="pie" title={emptyTitle} />
        )}
      </CardContent>
    </Card>
  )
}
