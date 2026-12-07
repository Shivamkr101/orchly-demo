'use client'

import React, { useMemo } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { format, parseISO } from 'date-fns'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'
import { PageBody } from '@/components/ui/page'
import { AreaChart, BarChart } from '@/components/ui/charts/cartesian'
import { MetricChart, type MetricDef } from '@/components/ui/charts/metric-chart'
import { faviconAxisTick } from '@/components/ui/charts/theme'
import { formatDate, niceMax } from '@/components/ui/charts/format'
import { sequentialColor } from '@/lib/theme/palette'
import { Delta } from '@/components/ui/delta'
import { getBrandFavicon } from '@/lib/favicon'
import { EmptyState } from '@/components/ui/empty-state'
import { useShoppingBrands, useShoppingSeries, isRefreshing, useViewTiming, type ShoppingFilters } from '@/hooks/useShoppingData'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { fmtNum, fmtPosition } from '../format'
import { Favicon, ProductImg } from '../Widgets'
import { ShoppingLeaderboard } from '../ShoppingLeaderboard'
import { TopVisibleBrands, type RankingCopy } from '@/components/ai-visibility/TopVisibleBrands'
import type { RankingMetric } from '@/components/ai-visibility/brand-rankings-card'
import { ShoppingWaitingState } from '../ShoppingEmptyState'
import { BrandsTabSkeleton } from '../Skeletons'

type LeaderboardRow = React.ComponentProps<typeof ShoppingLeaderboard>['data'][number] & { isOwn?: boolean }

/** What the Brands tab reads of the brands view: live (/api/shopping/analytics) or a sample answer. */
interface BrandsData {
  visibility?: { visibility?: number }
  leaderboard?: LeaderboardRow[]
  positionFrequency?: Array<{
    name: string; brand_domain?: string | null
    first_card: number; second_card: number; third_card: number; fourplus_card: number
  }>
  topProducts?: Array<{
    product_id: string; title: string; brand_name: string; brand_domain?: string | null
    image_url?: string | null; appearances: number; avg_position: number
  }>
}

interface SeriesData {
  trends?: Array<{ date: string; visibility: number; sov: number; position: number }>
  modeRateSeries?: Array<{ bucket: string; mode_rate: number }>
}

export function BrandsTab({ filters }: { filters: ShoppingFilters }) {
  const brands = useShoppingBrands(filters)
  const series = useShoppingSeries(filters)
  useViewTiming('shopping-brands', brands)
  const data = brands.data
  return (
    <BrandsView
      data={data}
      series={series.data}
      filters={filters}
      loading={brands.isLoading && !data}
      refreshing={isRefreshing(brands) || isRefreshing(series)}
    />
  )
}

/*
 * Top Visible Brands is AI Visibility's card on Shopping's data: product cards instead of answer
 * mentions, without sentiment (a card has none).
 */
const SHOPPING_RANKING_METRICS: RankingMetric[] = ['visibility', 'shareOfVoice', 'position']
const SHOPPING_RANKING_COPY: RankingCopy = {
  description: (d) => `The brands whose products appear most for each ${d}`,
  info: (d) => (
    <>
      Brands ranked within each {d} on shopping responses. Visibility is the share of that {d}&apos;s shopping
      responses showing the brand&apos;s products, share of voice its share of all product cards there, and
      position the average card slot its products land in (1 = first).
    </>
  ),
  empty: 'No shopping responses in this period',
}

/**
 * The Brands tab's layout, from its data. Also the tab's setup preview, on sample answers (no `filters`:
 * the rankings card then shows sample rankings instead of fetching). The rankings card mounts with the
 * page, not after the rest has loaded, so its request runs beside the others.
 */
export function BrandsView({ data, series, filters, loading = false, refreshing = false }: {
  data: BrandsData | undefined
  series?: SeriesData
  filters?: ShoppingFilters
  loading?: boolean
  refreshing?: boolean
}) {
  const rankings = (
    <TopVisibleBrands
      source="shopping"
      metrics={SHOPPING_RANKING_METRICS}
      copy={SHOPPING_RANKING_COPY}
      sampleOnly={!filters}
      workspaceId={filters?.workspaceId}
      selectedTopic={filters?.topicId ?? null}
      selectedPlatform={filters?.platform ?? 'all'}
      selectedDateRange={filters ? "custom" : "30"}
      customDateRange={filters ? { from: filters.startDate, to: filters.endDate } : undefined}
    />
  )
  if (loading) return <BrandsTabSkeleton footer={rankings} />
  if (!data) return <ShoppingWaitingState />
  // The sample answer carries its series inline.
  return <BrandsBody data={data} series={series ?? (filters ? undefined : data as SeriesData)} refreshing={refreshing} footer={rankings} />
}

function BrandsBody({ data, series, refreshing, footer }: { data: BrandsData; series?: SeriesData; refreshing: boolean; footer: React.ReactNode }) {
  const { workspaceSlug } = useParams() as { workspaceSlug: string }

  const modeSeries = useMemo(
    () => (series?.modeRateSeries || []).map((m) => {
      let label = String(m.bucket)
      try { label = format(parseISO(label), 'MMM dd') } catch {}
      return { bucket: label, rate: m.mode_rate }
    }),
    [series],
  )

  const vis = data.visibility || {}

  const positionData = (data.positionFrequency || []).map((p) => ({
    name: p.name, domain: p.brand_domain, First: p.first_card, Second: p.second_card, Third: p.third_card, '≥4': p.fourplus_card,
  }))
  // Ordinal parts of one count, so one hue stepping lighter: first card darkest.
  const POSITIONS = ['First', 'Second', 'Third', '≥4'] as const
  const posSeries = POSITIONS.map((key, i) => ({ key, label: key === '≥4' ? 'Fourth or later' : `${key} card`, color: sequentialColor(i, POSITIONS.length), format: 'integer' as const }))

  const ownRow: Partial<LeaderboardRow> = (data.leaderboard || []).find((b) => b.isOwn) || (data.leaderboard || [])[0] || {}
  const visibility = (vis.visibility ?? 0) * 100
  const sov = ownRow.share_of_voice ?? 0
  const position = ownRow.avg_position ?? 0
  const metrics: MetricDef[] = [
    { key: 'visibility', label: 'Visibility Score', value: `${visibility.toFixed(1)}%`, delta: <Delta value={ownRow.visibilityChange ?? null} suffix="%" decimals={1} />, format: 'percent', axis: 'pct',
      info: 'How often your products appear in shopping mode = (shopping responses with your product) ÷ (all shopping responses).' },
    { key: 'sov', label: 'Share of Voice', value: `${sov.toFixed(1)}%`, delta: <Delta value={ownRow.sovChange ?? null} suffix="%" decimals={1} />, format: 'percent', axis: 'pct',
      info: 'Your share of all product appearances across shopping responses in this period.' },
    { key: 'position', label: 'Avg Position', value: position > 0 ? `#${position.toFixed(1)}` : '-', delta: <Delta value={ownRow.positionChange ?? null} suffix="%" decimals={1} />, format: 'position', axis: 'rank',
      info: 'Average card slot your products land in (1 = first). Lower is better.' },
  ]
  const trendRows = (series?.trends || []).map((d) => ({ date: d.date, visibility: d.visibility, sov: d.sov, position: d.position }))

  return (
    <PageBody className={cn('pt-0 transition-opacity', refreshing && 'opacity-60')} aria-busy={refreshing}>
      {/* The metric chart beside the leaderboard, 7/5 of twelve: the same split as AI Visibility. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[9fr_5fr]">
        <div>
          {!series ? <Skeleton className="h-100 w-full" /> : <MetricChart
            metrics={metrics}
            data={trendRows}
            xFormat={(d) => formatDate(d)}
            defaultSelected={['visibility']}
            empty="No data for this period"
            axes={[{ id: 'pct', format: 'percent', domain: [0, niceMax] }, { id: 'rank', format: 'position', reversed: true, domain: [0, 'auto'] }]}
          />}
        </div>
        <div className="relative">
          <div className="max-lg:h-125 lg:absolute lg:inset-0">
            <ShoppingLeaderboard data={data.leaderboard || []} />
          </div>
        </div>
      </div>

      {/* Top Visible Products */}
      <Card className="flex flex-col overflow-hidden">
        <CardHeader>
          <CardTitle info="The products AI answers name most often in this period, in the answer text or in shopping cards, with their average rank among the products in an answer.">Top Visible Products</CardTitle>
          <CardDescription>The products AI answers name most</CardDescription>
        </CardHeader>
        <CardContent className="min-h-0 flex-1">
          {(data.topProducts || []).length === 0 ? (
            <EmptyState variant="section" art="bag" className="h-75" title="No products yet" />
          ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
            {(data.topProducts || []).map((p) => (
              <Card key={p.product_id} asChild interactive className="overflow-hidden">
                <Link href={`/${workspaceSlug}/shopping/products?product=${p.product_id}`}>
                <ProductImg url={p.image_url ?? undefined} alt={p.title} className="aspect-square size-auto w-full rounded-none" />
                <div className="p-2.5">
                  <div className="flex items-center gap-1.5">
                    <Favicon name={p.brand_name} domain={p.brand_domain} size={14} />
                    <span className="truncate text-xs text-muted-foreground">{p.brand_name}</span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-xs font-medium text-foreground">{p.title}</div>
                  <div className="mt-2.5 flex items-center gap-4">
                    <div>
                      <div className="text-xs text-muted-foreground">Appearances</div>
                      <div className="text-xm font-semibold text-foreground">{fmtNum(p.appearances)}</div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground">Avg Position</div>
                      <div className="text-xm font-semibold text-foreground">{fmtPosition(p.avg_position)}</div>
                    </div>
                  </div>
                </div>
                </Link>
              </Card>
            ))}
          </div>
          )}
        </CardContent>
      </Card>

      {/* Position Frequency + Shopping Mode Rate */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="flex flex-col overflow-hidden">
          <CardHeader>
            <CardTitle info={<InfoTip title="Position Frequency" formula="Appearances in each card slot ÷ all appearances">How often each brand&apos;s products land in the first, second, third or a later card. The first card is the one most people act on.</InfoTip>}>Position Frequency</CardTitle>
            <CardDescription>The frequency at which a product appears in each position</CardDescription>
          </CardHeader>
          <CardContent className="min-h-0 flex-1">
            {positionData.length === 0 ? (
              <EmptyState variant="section" art="chart" className="h-70" title="No position data for this period" />
            ) : (
            <BarChart
              data={positionData}
              xKey="name"
              series={posSeries}
              stacked
              legend
              allTicks
              xHeight={56}
              xTick={faviconAxisTick((name) => {
                const entry = (data.positionFrequency || []).find((b) => b.name === name)
                return { favicon: getBrandFavicon(entry?.name || name, entry?.brand_domain || undefined) }
              }, positionData.length)}
              className="h-70"
              label="How often each brand lands in each card position"
            />
            )}
          </CardContent>
        </Card>

        <Card className="flex flex-col overflow-hidden">
          <CardHeader>
            <CardTitle info={<InfoTip title="Shopping Mode Rate" formula="Responses with a shopping carousel ÷ all responses">Share of prompt runs that triggered shopping mode. Nothing can be won on a prompt that never triggers it.</InfoTip>}>Shopping Mode Rate</CardTitle>
            <CardDescription>Percent of prompts which triggered shopping mode</CardDescription>
          </CardHeader>
          <CardContent className="min-h-0 flex-1">
            {!series ? <Skeleton className="h-60 w-full" /> : modeSeries.length === 0 ? (
              <EmptyState variant="section" art="trend" className="h-60" title="No shopping mode data for this period" />
            ) : (
              <AreaChart data={modeSeries} xKey="bucket" series={[{ key: 'rate', label: 'Mode rate' }]} yFormat="percent" height="sm" label="Shopping mode rate over time" />
            )}
          </CardContent>
        </Card>
      </div>

      {footer}
    </PageBody>
  )
}
