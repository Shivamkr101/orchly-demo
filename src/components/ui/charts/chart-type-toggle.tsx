'use client'

import { ArrowTrendingUpIcon, ChartBarIcon } from '@heroicons/react/24/outline'

import { SegmentedControl } from '@/components/ui/segmented'

/*
 * The switch between a chart's shapes, in every widget header that has one.
 *
 * One definition, so the icons, their order and their size are the same on every page: the rising
 * line stands for a line or area chart, the bars for a bar or stacked bar chart.
 *
 *   <ChartTypeToggle value={type} onChange={setType} types={['area', 'bar']} />
 */
export type ChartShape = 'area' | 'line' | 'bar'

const SHAPES: Record<ChartShape, { icon: typeof ChartBarIcon; title: string }> = {
  area: { icon: ArrowTrendingUpIcon, title: 'Area chart' },
  line: { icon: ArrowTrendingUpIcon, title: 'Line chart' },
  bar: { icon: ChartBarIcon, title: 'Bar chart' },
}

export function ChartTypeToggle<T extends ChartShape>({
  value,
  onChange,
  types,
  barTitle,
}: {
  value: T
  onChange: (value: T) => void
  /** The shapes offered, in the order they are shown. */
  types: readonly T[]
  /** Overrides the bar option's name where the bars are stacked. */
  barTitle?: string
}) {
  return (
    <SegmentedControl
      size="sm"
      value={value}
      onChange={onChange}
      options={types.map((t) => ({
        value: t,
        icon: SHAPES[t].icon,
        title: t === 'bar' && barTitle ? barTitle : SHAPES[t].title,
      }))}
    />
  )
}
