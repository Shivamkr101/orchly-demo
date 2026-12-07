'use client'

import React, { useMemo } from 'react'
import dynamic from 'next/dynamic'
import type { DateRange } from 'react-day-picker'
import { AIVisibilityChart } from '../AIVisibilityChart'
import { AIVisibilityLeaderboard, type LeaderboardBrand } from '../AIVisibilityLeaderboard'
import { PageBody } from '@/components/ui/page'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useAnalytics, useBrandRankings } from '@/hooks/useAIVisibilityData'
import { LazyWidget, WidgetSkeleton } from '../LazyWidget'
import { Refreshing } from '../refreshing'
import { useViewTiming } from '../use-view-timing'
import type { SectionTopic } from '../section-topic'

/*
 * Below the fold: each card's code loads when it scrolls near the viewport (LazyWidget), not with
 * the page. The Recent Mentions drawer's markdown renderer loads later still, on first open.
 */
const PlatformVisibilityTable = dynamic(() => import('../PlatformVisibilityTable').then((m) => m.PlatformVisibilityTable), { ssr: false, loading: () => <WidgetSkeleton /> })
const PerceptionSummaryCard = dynamic(() => import('../perception/PerceptionSummaryCard').then((m) => m.PerceptionSummaryCard), { ssr: false, loading: () => <WidgetSkeleton /> })
const TopCitedDomainsTable = dynamic(() => import('../TopCitedDomainsTable').then((m) => m.TopCitedDomainsTable), { ssr: false, loading: () => <WidgetSkeleton /> })
const RecentBrandMentionsWidget = dynamic(() => import('../RecentBrandMentionsWidget').then((m) => m.RecentBrandMentionsWidget), { ssr: false, loading: () => <WidgetSkeleton /> })
const TopVisibleBrands = dynamic(() => import('../TopVisibleBrands').then((m) => m.TopVisibleBrands), { ssr: false, loading: () => <WidgetSkeleton /> })
const PerformanceMatrix = dynamic(() => import('../PerformanceMatrix').then((m) => m.PerformanceMatrix), { ssr: false, loading: () => <WidgetSkeleton /> })

interface OverviewTabProps {
  selectedTopic: string | null
  selectedDateRange: string
  customDateRange?: DateRange
  selectedPlatform: string
  currentTopic?: SectionTopic | null
  workspaceId?: string | null
  /** The own brand when no single topic is selected. */
  primaryBrandName?: string
  primaryBrandDomain?: string
  /** 'primary' for the own brand, else the simulated brand as JSON {name, domain}. */
  brandParam: string
  /** Brand names checked for comparison; they narrow the leaderboard. */
  compareBrands?: Set<string>
}

/** A card-shaped placeholder at a fixed height, while the Overview's one payload loads. */
function CardSkeleton({ className }: { className?: string }) {
  return (
    <Card className={className}>
      <CardHeader><Skeleton className="h-4 w-1/3" /></CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-56" />
      </CardContent>
    </Card>
  )
}

export function OverviewTab({
  selectedTopic,
  selectedDateRange,
  customDateRange,
  selectedPlatform,
  currentTopic,
  workspaceId,
  primaryBrandName,
  primaryBrandDomain,
  brandParam,
  compareBrands,
}: OverviewTabProps) {
  // Fetch data for the brand on screen (own brand by default; any competitor via the picker).
  const analyticsQ = useAnalytics({
    topicId: selectedTopic,
    dateRange: selectedDateRange,
    customDateRange,
    platform: selectedPlatform,
    brand: brandParam,
    workspaceId,
  })
  const analytics = analyticsQ.data?.data
  const analyticsLoading = analyticsQ.isLoading
  const refreshing = analyticsQ.isFetching && analyticsQ.isPlaceholderData
  useViewTiming('ai-visibility-overview', analyticsQ)

  // Started with the page, not when the card scrolls into view: the rankings sit below the fold.
  // One payload carries all three dimensions, so the cards' Platform / Topic / Prompt switch is free.
  useBrandRankings('platform', selectedTopic, workspaceId || null, selectedDateRange, selectedPlatform, customDateRange)

  // With two or more brands checked the leaderboard shows only those, the own brand always kept;
  // fewer checked shows every brand.
  const isComparing = (compareBrands?.size || 0) > 1
  const comparedCompetitors = useMemo(() => {
    const comps: LeaderboardBrand[] = analytics?.competitors || []
    if (!isComparing) return comps
    return comps.filter((c) => c?.isPrimaryBrand || (c?.competitorName && compareBrands!.has(c.competitorName)))
  }, [analytics, isComparing, compareBrands])

  const brandName = currentTopic?.primary_brand_name || primaryBrandName
  const brandDomain = currentTopic?.primary_brand_domain || primaryBrandDomain
  // Nothing to show yet (first visit, nothing cached): each card holds its place with a skeleton.
  const pending = analyticsLoading && !analytics

  return (
    <PageBody className="pt-0">
      {/* 9/5 tracks: the leaderboard needs room for brand names with numbers beside them. min-w-0 so
          a wide chart shrinks its track instead of overflowing it. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[9fr_5fr]">
        <div className="min-w-0">
          {pending ? <CardSkeleton className="h-full min-h-100" /> : (
            <Refreshing active={refreshing}>
              <AIVisibilityChart
                data={analytics?.trends || []}
                allData={analytics?.allTrends || analytics?.trends || []}
                overallMetrics={analytics?.overall}
              />
            </Refreshing>
          )}
        </div>

        {/* Leaderboard: taken out of flow on lg (absolute) so the row height is driven only by the
            chart; it fills that height and scrolls internally. Fixed height when stacked. */}
        <div className="relative min-w-0">
          <div className="lg:absolute lg:inset-0 max-lg:h-125">
            {pending ? <CardSkeleton className="h-full" /> : (
              <Refreshing active={refreshing} className="h-full">
                <AIVisibilityLeaderboard
                  data={comparedCompetitors}
                  primaryBrand={currentTopic?.primary_brand || primaryBrandName || 'Your Brand'}
                  previousPeriodData={analytics?.allCompetitors || undefined}
                />
              </Refreshing>
            )}
          </div>
        </div>
      </div>

      {/* Platform-wise Visibility and Perception */}
      <LazyWidget>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {pending ? <><CardSkeleton /><CardSkeleton /></> : (
            <>
              <Refreshing active={refreshing}>
                <PlatformVisibilityTable data={analytics?.byModel || {}} previousPeriodData={analytics?.allByModel || undefined} />
              </Refreshing>
              <Refreshing active={refreshing}>
                <PerceptionSummaryCard
                  sentiment={analytics?.sentimentAnalysis}
                  primaryBrandName={brandName}
                  primaryBrandDomain={brandDomain}
                  selectedDateRange={selectedDateRange}
                  customDateRange={customDateRange}
                  selectedPlatform={selectedPlatform}
                />
              </Refreshing>
            </>
          )}
        </div>
      </LazyWidget>

      {/* Top Cited Domains and Recent Brand Mentions */}
      <LazyWidget>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {pending ? <><CardSkeleton /><CardSkeleton /></> : (
            <>
              <Refreshing active={refreshing}>
                <TopCitedDomainsTable data={analytics?.topDomains || []} loading={analyticsLoading} />
              </Refreshing>
              <Refreshing active={refreshing}>
                <RecentBrandMentionsWidget data={analytics?.recentMentions || []} primaryBrandName={brandName} primaryBrandDomain={brandDomain} />
              </Refreshing>
            </>
          )}
        </div>
      </LazyWidget>

      {/* Top Visible Brands by topic / platform / prompt: full width, its own payload */}
      <LazyWidget>
        <TopVisibleBrands
          workspaceId={workspaceId}
          selectedTopic={selectedTopic}
          selectedDateRange={selectedDateRange}
          customDateRange={customDateRange}
          selectedPlatform={selectedPlatform}
        />
      </LazyWidget>

      {/* Performance Matrix: every brand against every topic / platform / prompt, same payload as above */}
      <LazyWidget>
        <PerformanceMatrix
          workspaceId={workspaceId}
          selectedTopic={selectedTopic}
          selectedDateRange={selectedDateRange}
          customDateRange={customDateRange}
          selectedPlatform={selectedPlatform}
        />
      </LazyWidget>
    </PageBody>
  )
}
