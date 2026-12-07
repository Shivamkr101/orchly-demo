'use client'
import { ChevronDownIcon, UserIcon } from '@heroicons/react/24/outline'
import { RobotIcon } from '@/components/icons'

import React, { useMemo, memo } from 'react'
import Image from 'next/image'
import { format, parseISO, subDays, isWithinInterval } from 'date-fns'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Delta } from '@/components/ui/delta'
import { Stat, StatGroup } from '@/components/ui/stat'
import { EmptyState } from '@/components/ui/empty-state'
// Chart parts from their own files, not the charts barrel, so this tab does not pull in every chart.
import { AreaChart, type ChartSeries } from '@/components/ui/charts/cartesian'
import { SeriesToggle } from '@/components/ui/charts/series-toggle'
import { seriesColor } from '@/lib/theme/palette'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { cn } from '@/lib/utils'
import { AI_TRAFFIC_PLATFORMS } from '@/lib/platforms'

interface TrendDataPoint {
  date: string
  aiBotVisits: number
  humanVisits: number
}

const EMPTY_CHART_DATA: TrendDataPoint[] = []

interface PlatformMetrics {
  platform: string
  platformName: string
  aiBotVisits: number
  humanVisits: number
  aiBotChange?: number
  humanChange?: number
  icon?: string
}

interface AITrafficChartProps {
  data: TrendDataPoint[]
  platforms: PlatformMetrics[]
  selectedPlatform: string | null
  showBot: boolean
  showHuman: boolean
  onPlatformSelect: (platform: string | null) => void
  onToggleBot: (checked: boolean) => void
  onToggleHuman: (checked: boolean) => void
  dateRange?: string
  customDateRange?: { from: Date; to: Date } | undefined
  onPlatformCardSwap?: (cardIndex: number, newPlatform: string) => void
}

/* Bot and human visits keep one colour each wherever they are plotted (the Human vs AI donut too). */
export const BOT_COLOR = seriesColor(0)
export const HUMAN_COLOR = seriesColor(1)

export const AITrafficChart = memo(function AITrafficChart({
  data,
  platforms,
  selectedPlatform,
  showBot,
  showHuman,
  onPlatformSelect,
  onToggleBot,
  onToggleHuman,
  dateRange = '14d',
  customDateRange,
  onPlatformCardSwap,
}: AITrafficChartProps) {
  const chartData = useMemo(() => {
    if (!data || !Array.isArray(data) || data.length === 0) return EMPTY_CHART_DATA

    try {
      // Preset ranges count back from the newest day in the data, not from today.
      const maxDateInData = data.reduce((max, d) => {
        const date = parseISO(d.date)
        return date > max ? date : max
      }, new Date(0))

      let startDate: Date
      let endDate = maxDateInData
      if (dateRange === 'custom' && customDateRange?.from && customDateRange?.to) {
        startDate = customDateRange.from
        endDate = customDateRange.to
      } else {
        startDate = subDays(endDate, dateRange === '7d' ? 7 : dateRange === '30d' ? 30 : dateRange === '90d' ? 90 : 14)
      }

      return data
        .filter((d) => isWithinInterval(parseISO(d.date), { start: startDate, end: endDate }))
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .map((d) => {
          try {
            return { ...d, formattedDate: format(parseISO(d.date), 'MMM dd') }
          } catch {
            // An unparseable date is shown as sent.
            return { ...d, formattedDate: d.date }
          }
        })
    } catch {
      // isWithinInterval throws when a custom range ends before it starts; that range has no points.
      return EMPTY_CHART_DATA
    }
  }, [data, dateRange, customDateRange])

  const showAny = showBot || showHuman

  if (!platforms || platforms.length === 0) {
    return (
      <Card>
        <EmptyState
          variant="section"
          art="chart"
          className="h-125"
          title="No AI platforms seen yet"
        />
      </Card>
    )
  }

  // Picking a platform with both series hidden turns them back on, so the pick is visible.
  const select = (platform: string | null) => {
    onPlatformSelect(platform)
    if (platform && !showBot && !showHuman) {
      onToggleBot(true)
      onToggleHuman(true)
    }
  }

  const allPlatformsCard = platforms.find((p) => p.platform === 'all')
  const individualPlatformCards = platforms.filter((p) => p.platform !== 'all')

  return (
    <Card className="overflow-hidden">
      <StatGroup columns={allPlatformsCard ? 5 : 4} divided>
        {allPlatformsCard && (
          <PlatformStatCard
            platform={allPlatformsCard}
            selected={selectedPlatform === 'all'}
            onSelect={(on) => select(on ? 'all' : null)}
          />
        )}
        {individualPlatformCards.map((platform, cardIndex) => (
          <PlatformStatCard
            key={platform.platform}
            platform={platform}
            selected={selectedPlatform === platform.platform}
            onSelect={(on) => select(on ? platform.platform : null)}
            onSwap={onPlatformCardSwap ? (next) => onPlatformCardSwap(cardIndex, next) : undefined}
          />
        ))}
      </StatGroup>

      <CardContent className="pt-4">
        <div className="mb-4 flex items-center justify-end gap-4">
          <SeriesToggle icon={RobotIcon} label="Bot" color={BOT_COLOR} checked={showBot} onCheckedChange={onToggleBot} />
          <SeriesToggle icon={UserIcon} label="Human" color={HUMAN_COLOR} checked={showHuman} onCheckedChange={onToggleHuman} />
        </div>

        <AreaChart
          data={showAny ? chartData : []}
          xKey="formattedDate"
          series={[
            ...(showBot ? [{ key: 'aiBotVisits', label: 'AI Bot Visits', color: BOT_COLOR }] : []),
            ...(showHuman ? [{ key: 'humanVisits', label: 'Human Visits', color: HUMAN_COLOR }] : []),
          ] as ChartSeries[]}
          yFormat="integer"
          className="h-80"
          /* Two different pieces of news: both series switched off is a choice the reader made,
             an empty period is the data. The copy has to say which, or the toggles read as broken. */
          empty={!showAny ? 'Bot and Human are both switched off' : 'No visits in this period'}
          label="AI bot and human visits over time"
        />
      </CardContent>
    </Card>
  )
})

/** One platform's bot and human totals; clicking it plots that platform. */
function PlatformStatCard({
  platform, selected, onSelect, onSwap,
}: {
  platform: PlatformMetrics
  selected: boolean
  onSelect: (on: boolean) => void
  /** Swap this card for another platform. Omitted on the "All Platforms" card. */
  onSwap?: (platform: string) => void
}) {
  const swapOptions = onSwap ? AI_TRAFFIC_PLATFORMS.filter((p) => p.value !== 'all' && p.value !== platform.platform) : []
  return (
    <Stat
      selected={selected}
      onSelect={() => onSelect(!selected)}
      leading={platform.icon && (
        <Image
          src={platform.icon}
          alt=""
          width={18}
          height={18}
          className="shrink-0 rounded"
          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }}
        />
      )}
      label={platform.platformName}
      trailing={swapOptions.length > 0 && <SwapPlatform options={swapOptions} onSwap={(v) => onSwap?.(v)} />}
    >
      <StatLine label="Bot" value={platform.aiBotVisits} change={platform.aiBotChange} className="mb-1.5" />
      <StatLine label="Human" value={platform.humanVisits} change={platform.humanChange} />
    </Stat>
  )
}

/**
 * Swap a card for another platform: a searchable list, height-capped so a long platform list
 * scrolls instead of running off the screen.
 */
function SwapPlatform({ options, onSwap }: { options: typeof AI_TRAFFIC_PLATFORMS; onSwap: (platform: string) => void }) {
  const [open, setOpen] = React.useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label="Swap platform" onClick={(e) => e.stopPropagation()}>
          <ChevronDownIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0" onClick={(e) => e.stopPropagation()}>
        <Command>
          <CommandInput placeholder="Search platforms…" />
          <CommandList>
            <CommandEmpty>No platforms</CommandEmpty>
            {options.map((p) => (
              <CommandItem key={p.value} value={`${p.label} ${p.value}`} onSelect={() => { onSwap(p.value); setOpen(false) }}>
                <Image src={p.icon} alt="" width={16} height={16} className="rounded" />
                <span className="truncate">{p.label}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function StatLine({ label, value, change, className }: { label: string; value: number; change?: number; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between', className)}>
      <span className="text-sm text-foreground">{label}</span>
      <div className="flex items-center gap-1">
        <span className="text-xl text-foreground tabular-nums">{value.toLocaleString()}</span>
        <Delta value={change} suffix="%" decimals={2} />
      </div>
    </div>
  )
}
