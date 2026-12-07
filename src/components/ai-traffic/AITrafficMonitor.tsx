'use client'

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { PageBody } from '@/components/ui/page'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { cn } from '@/lib/utils'
import { reportViewTiming } from '@/lib/perf/view-timing'
import { AITrafficChart } from './AITrafficChart'
import { RankedBarList, type RankedRow } from './RankedBarList'
import { countryFlag } from '@/lib/ai-traffic/countries'
import { BotTypePieChart } from './BotTypePieChart'
import { HumanVsAIChart } from './HumanVsAIChart'
import { StatusCodesCard } from './StatusCodesCard'
import { AITrafficWaitingState } from './AITrafficWaitingState'
import { AITrafficSetupScreen } from './AITrafficSetup'
import { AITrafficSkeleton } from './AITrafficSkeleton'
import { useAITrafficStore } from '@/stores/ai-traffic-store'
import { AI_TRAFFIC_PLATFORMS } from '@/lib/platforms'
import {
  aiTrafficOverviewQuery,
  aiTrafficStatusQuery,
  useTrafficFilters,
  type PlatformCardRow,
  type TopPlatformRow,
  type TrendRow,
} from './queries'

/** Bot vs human is THE split in AI traffic: a crawler reading you and a person arriving from an
    answer are different outcomes, so the ranked lists show one at a time rather than summing them. */
const SPLIT_VIEWS = [
  { key: 'bot', label: 'Bots' },
  { key: 'human', label: 'Humans' },
]
type Split = 'bot' | 'human'

const EMPTY_TREND: TrendRow[] = []
const EMPTY_TOP: TopPlatformRow[] = []

interface AITrafficMonitorProps {
  workspaceSlug: string
  sampleMode: boolean
}

/**
 * The Analytics tab. One cached request (/api/ai-traffic/overview) answers everything on it, fired
 * straight away rather than after a tracking-status check: SetupGate has already answered whether
 * tracking is connected, and the status read here only guards the rare "removed since" case, in
 * parallel. A filter change keeps the current numbers on screen, dimmed, until the new ones land.
 */
export function AITrafficMonitor({ workspaceSlug, sampleMode }: AITrafficMonitorProps) {
  const { platformFilter, dateRange, customDateRange } = useAITrafficStore()
  const filters = useTrafficFilters()

  /* One switch drives both cards: reading platforms as bots and countries as humans at the same
     time compares two different populations, which is how you end up with a wrong conclusion. */
  const [split, setSplit] = useState<Split>('bot')
  const [selectedChartPlatform, setSelectedChartPlatform] = useState<string | null>(platformFilter === 'all' ? 'all' : null)
  const [showBot, setShowBot] = useState(true)
  const [showHuman, setShowHuman] = useState(true)
  // The four swappable platform cards beside "All Platforms".
  const [customPlatformCards, setCustomPlatformCards] = useState<string[]>(['chatgpt', 'perplexity', 'claude', 'gemini'])

  const mountedAt = useRef(performance.now())
  const statusQ = useQuery({ ...aiTrafficStatusQuery(workspaceSlug, sampleMode), enabled: !!workspaceSlug })
  const overviewQ = useQuery({
    ...aiTrafficOverviewQuery(workspaceSlug, filters, sampleMode),
    enabled: !!workspaceSlug,
    placeholderData: keepPreviousData,
  })
  const data = overviewQ.data
  const refreshing = overviewQ.isFetching && overviewQ.isPlaceholderData

  // How long until real numbers painted, and where they came from: restored from sessionStorage
  // (updated before this page load), already in memory from an earlier visit, or the network.
  const paintSource = useRef<'persisted' | 'memory' | 'network'>(
    !overviewQ.data ? 'network' : overviewQ.dataUpdatedAt < performance.timeOrigin ? 'persisted' : 'memory',
  )
  useEffect(() => {
    if (!data || sampleMode) return
    reportViewTiming({ view: 'ai-traffic-overview', source: paintSource.current, ms: performance.now() - mountedAt.current })
  }, [!!data]) // eslint-disable-line react-hooks/exhaustive-deps

  // Header filter to a platform clears the "All Platforms" card selection, and back.
  useEffect(() => {
    if (platformFilter === 'all') setSelectedChartPlatform((s) => (s === null ? 'all' : s))
    else setSelectedChartPlatform((s) => (s === 'all' ? null : s))
  }, [platformFilter])

  const handleChartPlatformSelect = useCallback((platform: string | null) => setSelectedChartPlatform(platform), [])
  const handlePlatformCardSwap = useCallback((cardIndex: number, newPlatform: string) => {
    setCustomPlatformCards((prev) => prev.map((p, i) => (i === cardIndex ? newPlatform : p)))
  }, [])
  const handleToggleBot = useCallback((checked: boolean) => setShowBot(checked), [])
  const handleToggleHuman = useCallback((checked: boolean) => setShowHuman(checked), [])

  // A card picked on the chart wins over the header filter.
  const filteredChartData = useMemo(() => {
    if (!data) return EMPTY_TREND
    const active = selectedChartPlatform || (platformFilter !== 'all' ? platformFilter : null)
    if (active && active !== 'all' && data.platformTrendData[active]) return data.platformTrendData[active]
    return data.trendData
  }, [data, platformFilter, selectedChartPlatform])

  // "All Platforms" plus the four chosen cards; a platform with no data yet shows zeros.
  const filteredPlatformsData = useMemo(() => {
    const cards = data?.platformCards ?? []
    const all = cards.find((p) => p.platform === 'all')
    const result: PlatformCardRow[] = all ? [all] : []
    for (const id of customPlatformCards) {
      let card = cards.find((p) => p.platform === id)
      if (!card && id !== 'all') {
        const option = AI_TRAFFIC_PLATFORMS.find((p) => p.value === id)
        if (option) card = { platform: id, platformName: option.label, aiBotVisits: 0, humanVisits: 0, icon: option.icon }
      }
      if (card && card.platform !== 'all') result.push(card)
    }
    return result
  }, [data, customPlatformCards])

  const filteredTopPlatforms = useMemo(() => {
    if (!data) return EMPTY_TOP
    return platformFilter === 'all' ? data.topPlatforms : data.topPlatforms.filter((p) => p.platform === platformFilter)
  }, [data, platformFilter])

  const platformRows = useMemo<RankedRow[]>(() => filteredTopPlatforms.map((p) => ({
    key: p.platform,
    label: p.platformName,
    value: split === 'bot' ? (p.aiVisits || 0) : (p.humanVisits || 0),
    change: split === 'bot' ? p.botVisitsChange : p.humanVisitsChange,
    icon: (
      /* Plain <img>: the icon set includes remote-ish paths and odd formats (.ico, .webp) that
         next/image would need per-host config for, and these are 16px marks, not content. */
      <img
        src={p.icon || '/provider-logos/default.svg'}
        alt=""
        className="size-4 rounded object-contain"
        onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }}
      />
    ),
  })), [filteredTopPlatforms, split])

  const countryRows = useMemo<RankedRow[]>(() => (data?.topCountries ?? []).map((c) => ({
    key: c.country,
    label: c.country,
    value: split === 'bot' ? (c.botVisits || 0) : (c.humanVisits || 0),
    change: split === 'bot' ? c.botVisitsChange : c.humanVisitsChange,
    icon: <span className="text-base" role="img" aria-label={c.country}>{countryFlag(c.country)}</span>,
  })), [data, split])

  const customFrom = customDateRange?.from?.getTime()
  const customTo = customDateRange?.to?.getTime()
  const chartCustomRange = useMemo(
    () => (customFrom && customTo ? { from: new Date(customFrom), to: new Date(customTo) } : undefined),
    [customFrom, customTo],
  )

  // NOT CONNECTED: SetupGate owns this before the page renders; this is the fallback for a tracking
  // method removed since the last check, and it shows the same setup screen.
  const integration = statusQ.data?.integration
  if (!sampleMode && statusQ.isSuccess && (!integration || integration.needsSetup)) {
    return <AITrafficSetupScreen tab="analytics" />
  }

  if (!data) {
    if (overviewQ.isError) {
      return (
        <EmptyState
          variant="blocked"
          title="AI traffic could not load"
          description="Something went wrong fetching your numbers."
          action={<Button onClick={() => overviewQ.refetch()}>Try again</Button>}
        />
      )
    }
    return <AITrafficSkeleton />
  }

  /*
   * CONNECTED, NOTHING RECORDED YET. Checked on totals rather than a sync flag because there is no
   * backfill here: the edge worker logs hits as they happen, so "no rows" means "nothing has
   * visited since setup", which is normal on day one and worth saying out loud.
   */
  if (!sampleMode && !data.totals.botVisits && !data.totals.humanVisits) {
    return <AITrafficWaitingState />
  }

  return (
    <div aria-busy={refreshing || undefined} className={cn('transition-opacity duration-200', refreshing && 'pointer-events-none opacity-60')}>
      <PageBody>
        <AITrafficChart
          data={filteredChartData}
          platforms={filteredPlatformsData}
          selectedPlatform={selectedChartPlatform}
          showBot={showBot}
          showHuman={showHuman}
          onPlatformSelect={handleChartPlatformSelect}
          onToggleBot={handleToggleBot}
          onToggleHuman={handleToggleHuman}
          dateRange={dateRange}
          customDateRange={chartCustomRange}
          onPlatformCardSwap={handlePlatformCardSwap}
        />

        {/* Platforms + countries, side by side: one measure per row, which a ranked list says
            faster than a table can. */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <RankedBarList
            title="Platforms"
            hint="The AI product whose bot or referral brought this traffic, such as ChatGPT, Perplexity or Gemini."
            views={SPLIT_VIEWS}
            view={split}
            onViewChange={(v) => setSplit(v as Split)}
            valueLabel={split === 'bot' ? 'Bot visits' : 'Human visits'}
            rows={platformRows}
            empty={split === 'bot'
              ? { title: 'No bot visits yet', description: 'Platforms appear here once an AI crawler reaches your site.' }
              : { title: 'No human visits yet', description: 'Platforms appear here once someone clicks through from an AI answer.' }}
          />
          <RankedBarList
            title="Countries"
            hint="Where the request came from, based on the visitor or bot IP address."
            views={SPLIT_VIEWS}
            view={split}
            onViewChange={(v) => setSplit(v as Split)}
            valueLabel={split === 'bot' ? 'Bot visits' : 'Human visits'}
            rows={countryRows}
            empty={split === 'bot'
              ? { title: 'No bot visits yet', description: 'Countries appear here once an AI crawler reaches your site.' }
              : { title: 'No human visits yet', description: 'Countries appear here once someone clicks through from an AI answer.' }}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <BotTypePieChart data={data.botTypeDistribution} spoofedVisits={data.totals.spoofedVisits || 0} />
          <HumanVsAIChart data={{ botVisits: data.totals.botVisits || 0, humanVisits: data.totals.humanVisits || 0 }} />
        </div>

        {/* Whether bots got the page: full width, since each code row carries share, URLs and change. */}
        <StatusCodesCard data={data.statusCodes} />
      </PageBody>
    </div>
  )
}
