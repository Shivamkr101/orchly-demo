'use client'

import * as React from 'react'
import { Treemap as RTreemap } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipFrame, ChartTooltipRow, CHART_HEIGHT, type ChartHeight } from './theme'
import { cn } from '@/lib/utils'

/*
 * Parts of one whole sized by a measure: topic clusters by search volume. A tile's colour is passed
 * in (a status tone or a step of the blue ramp) because what it encodes differs by chart; the
 * selected tile gets a dark outline. Labels show only where the tile has room for them.
 *
 *   <Treemap items={clusters.map((c) => ({ id: c.id, name: c.name, value: c.volume, color, sub: '46 kw' }))}
 *     selected={id} onSelect={setId} />
 */
// A type alias, not an interface: recharts' data rows need the implicit index signature.
export type TreemapItem = {
  id: string
  name: string
  value: number
  color: string
  /** Text under the name ("38.2k · 46 keywords"). */
  sub?: string
  /** Light text for a dark tile. */
  onDark?: boolean
}

export function Treemap({
  items, selected, onSelect, tooltip, height = 'md', className, label, empty = 'No data yet',
}: {
  items: TreemapItem[]
  selected?: string | null
  onSelect?: (id: string) => void
  tooltip?: (item: TreemapItem) => { label: React.ReactNode; value: React.ReactNode }[]
  height?: ChartHeight
  className?: string
  label?: string
  empty?: string
}) {
  const data = items.filter((i) => i.value > 0)
  if (!data.length) {
    return <div className={cn('flex items-center justify-center text-sm text-muted-foreground', CHART_HEIGHT[height], className)}>{empty}</div>
  }

  // Recharts clones Tile with the node's layout and the item's own fields spread on.
  const Tile = (props: Partial<TreemapItem> & { x?: number; y?: number; width?: number; height?: number; depth?: number }) => {
    const { x = 0, y = 0, width = 0, height: h = 0, depth } = props
    // Recharts also draws the root node (depth 0): skip it, or its unfilled box frames the whole map.
    if (depth === 0) return null
    const item = data.find((d) => d.id === props.id) ?? (props as TreemapItem)
    if (!item?.id || width <= 0 || h <= 0) return null
    const isSel = selected === item.id
    const fg = item.onDark ? 'var(--primary-foreground)' : 'var(--foreground)'
    const room = width > 72 && h > 30
    const maxChars = Math.max(4, Math.floor((width - 16) / 6.6))
    const name = item.name.length > maxChars ? `${item.name.slice(0, maxChars - 1)}…` : item.name
    return (
      <g
        role={onSelect ? 'button' : undefined}
        tabIndex={onSelect ? 0 : undefined}
        aria-label={item.name}
        style={{ cursor: onSelect ? 'pointer' : 'default', outline: 'none' }}
        onClick={() => onSelect?.(item.id)}
        onKeyDown={(e) => { if (onSelect && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(item.id) } }}
      >
        <rect x={x} y={y} width={width} height={h} rx={8} fill={item.color} stroke="var(--background)" strokeWidth={3} />
        {isSel && <rect x={x + 3} y={y + 3} width={Math.max(0, width - 6)} height={Math.max(0, h - 6)} rx={6} fill="none" stroke="var(--foreground)" strokeWidth={1.5} />}
        {room && <text x={x + 10} y={y + 20} fill={fg} fontSize={12} fontWeight={600}>{name}</text>}
        {room && h > 50 && item.sub && <text x={x + 10} y={y + 36} fill={fg} fillOpacity={0.8} fontSize={11}>{item.sub}</text>}
      </g>
    )
  }

  return (
    <ChartContainer label={label} className={cn(CHART_HEIGHT[height], className)}>
      <RTreemap data={data} dataKey="value" nameKey="name" isAnimationActive={false} content={<Tile />} aspectRatio={4 / 3}>
        <ChartTooltip
          content={({ active, payload }) => {
            const item = active && (payload?.[0]?.payload as TreemapItem | undefined)
            if (!item) return null
            return (
              <ChartTooltipFrame>
                <div className="mb-1 font-medium text-foreground">{item.name}</div>
                <div className="flex flex-col gap-1">
                  {(tooltip?.(item) ?? [{ label: 'Value', value: item.value.toLocaleString() }]).map((r, i) => <ChartTooltipRow key={i} label={r.label} value={r.value} />)}
                </div>
              </ChartTooltipFrame>
            )
          }}
        />
      </RTreemap>
    </ChartContainer>
  )
}
