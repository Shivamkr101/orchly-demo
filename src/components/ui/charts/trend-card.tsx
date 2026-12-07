'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartTypeToggle } from '@/components/ui/charts/chart-type-toggle'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TimeSeriesChart, type CartesianChartProps } from './cartesian'
import { GRAIN_OPTIONS, type Grain } from './format'

/*
 * One trend in a card: title, a daily/weekly/monthly grain and a bar/line switch in the header,
 * the chart under it.
 *
 *   <TrendCard title="Citation share over time" data={rows} series={[{ key: 'share', label: 'Share' }]}
 *     yFormat="percent" grain={{ value: g, onChange: setG }} />
 */
export function TrendCard({
  title, media, description, info, actions, grain, defaultType = 'bar', className, height = 'sm', ...chart
}: Omit<CartesianChartProps, 'height'> & {
  title: React.ReactNode
  /** A brand favicon or logo beside the title (CardTitle's media slot). */
  media?: React.ReactNode
  description?: React.ReactNode
  /** The (i) body beside the title. */
  info?: React.ReactNode
  /** More header controls, before the grain. */
  actions?: React.ReactNode
  grain?: { value: Grain; onChange: (g: Grain) => void }
  defaultType?: 'bar' | 'line'
  height?: CartesianChartProps['height']
}) {
  const [type, setType] = React.useState<'bar' | 'line'>(defaultType)
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader
        actions={
          <>
            {actions}
            {grain && (
              <Select value={grain.value} onValueChange={(v) => grain.onChange(v as Grain)}>
                <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {GRAIN_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <ChartTypeToggle value={type} onChange={setType} types={['bar', 'line']} />
          </>
        }
      >
        <CardTitle media={media} info={info}>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col">
        <TimeSeriesChart type={type} height={height} className="min-h-60 flex-1" {...chart} />
      </CardContent>
    </Card>
  )
}
