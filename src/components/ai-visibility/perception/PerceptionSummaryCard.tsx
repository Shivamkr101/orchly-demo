'use client'

import React, { useMemo } from 'react'
import { useParams } from 'next/navigation'
import type { DateRange } from 'react-day-picker'
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { InfoTip } from '@/components/ui/info-tip'
import { Skeleton } from '@/components/ui/skeleton'
import { sentimentBand } from '@/components/ui/sentiment-badge'
import { resolveRange } from '@/hooks/useAIVisibilityData'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { getBrandFavicon } from '@/lib/favicon'
import { useBrandFilter } from '../BrandFilterContext'
import { goToTab } from '../tab-loaders'
import { usePerceptionOverview } from './use-perception'
import { SENTIMENT_COLORS } from '@/lib/theme/palette'
import { BarRow, ToneBar, pct, toneChip } from './parts'

/*
 * The Overview's Perception card: the sentiment score (tracked prompts, from the Overview payload
 * already on screen) and the top qualities and objections AI gives for the brand (the weekly
 * perception prompts). Everything else lives on the Perception tab it links to.
 */

const BAND = {
  positive: { label: 'Positive', tone: 'green' },
  neutral: { label: 'Neutral', tone: 'gray' },
  negative: { label: 'Negative', tone: 'red' },
} as const
const TOP = 5

interface Props {
  /** The Overview payload's sentiment reading for the brand on screen. */
  sentiment?: { avgSentiment: number | null; positiveCount: number; neutralCount: number; negativeCount: number; answers?: number } | null
  primaryBrandName?: string
  primaryBrandDomain?: string | null
  selectedDateRange: string
  customDateRange?: DateRange
  selectedPlatform: string
}

export function PerceptionSummaryCard({ sentiment, primaryBrandName, primaryBrandDomain, selectedDateRange, customDateRange, selectedPlatform }: Props) {
  const params = useParams()
  const workspaceSlug = params.workspaceSlug as string
  const ws = useWorkspaceStore((s) => s.currentWorkspace)
  const range = useMemo(() => resolveRange(selectedDateRange, customDateRange), [selectedDateRange, customDateRange])
  // Same key as the Perception tab's own-brand overview, so opening the tab reuses it.
  const overview = usePerceptionOverview({ workspaceId: ws?.id, range, platform: selectedPlatform, brandId: null })
  const data = overview.data

  const score = sentiment?.avgSentiment ?? null
  const counted = sentiment ? sentiment.positiveCount + sentiment.neutralCount + sentiment.negativeCount : 0
  const qualities = (data?.attributes ?? []).slice(0, TOP)
  const objections = (data?.objections ?? []).slice(0, TOP)
  const qualityTotal = data?.attributes[0]?.totalAnswers ?? 0
  const objectionTotal = data?.objections[0]?.totalAnswers ?? 0

  const open = (view: string) => goToTab(workspaceSlug, 'perception', `view=${view}`)
  // The brand on screen: the simulated one when viewing as another brand, else the workspace's own.
  const brandFilter = useBrandFilter()
  const brandName = (brandFilter?.isSimulating ? brandFilter.activeBrand?.name : null) || primaryBrandName
  const brandDomain = (brandFilter?.isSimulating ? brandFilter.activeBrand?.domain : null) || primaryBrandDomain
  const info = (
    <InfoTip title="Sentiment" note="50 means AI answers mention the brand without praising or criticising it.">
      Each mention of the brand in an AI answer counts as positive (100), neutral (50) or negative (0).
      The score is their average.
    </InfoTip>
  )

  const nothing = (score == null || counted === 0) && !qualities.length && !objections.length

  return (
    <Card className="flex h-full flex-col">
      <CardHeader actions={<Button variant="secondary" onClick={() => open('reputation')}>View all</Button>}>
        <CardTitle info={info} title={brandName ? `How AI describes ${brandName}` : 'How AI describes your brand'}>
          <span className="inline-flex items-center gap-1.5">
            How AI describes
            {!brandName && ' your brand'}
            {brandName && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={getBrandFavicon(brandName, brandDomain ?? undefined)} alt="" className="ml-0.5 size-4 rounded-sm" />
                {brandName}
              </>
            )}
          </span>
        </CardTitle>
        <CardDescription>Sentiment, top qualities and objections across AI answers</CardDescription>
      </CardHeader>
      {nothing && !overview.isLoading ? (
        <EmptyState variant="section" icon={ChatBubbleLeftRightIcon} title="No perception yet" className="h-80" />
      ) : (
        <CardContent className="flex flex-1 flex-col gap-6">
          {score != null && counted > 0 && sentiment && (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <span className="text-3xl tabular-nums text-foreground">{Math.round(score)}</span>
                <Badge tone={BAND[sentimentBand(score)].tone}>{BAND[sentimentBand(score)].label}</Badge>
                {sentiment.answers != null && sentiment.answers > 0 && (
                  <span className="ml-auto text-xs text-muted-foreground">
                    {sentiment.answers.toLocaleString()} {sentiment.answers === 1 ? 'answer' : 'answers'}
                  </span>
                )}
              </div>
              {/* The split behind the score, full width, with its parts named underneath. */}
              <ToneBar positive={sentiment.positiveCount} neutral={sentiment.neutralCount} negative={sentiment.negativeCount} className="h-2 w-full" />
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-secondary">
                {([
                  ['Positive', sentiment.positiveCount, SENTIMENT_COLORS.positive],
                  ['Neutral', sentiment.neutralCount, 'var(--border-strong)'],
                  ['Negative', sentiment.negativeCount, SENTIMENT_COLORS.negative],
                ] as const).map(([label, n, color]) => (
                  <span key={label} className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />
                    {label}
                    <span className="tabular-nums text-foreground">{pct(n, counted)}%</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {overview.isLoading && !data ? (
            <div className="space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-24" /></div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              <SummaryList
                heading="Top qualities"
                empty="None yet"
                rows={qualities.map((g) => {
                  const chip = toneChip(g.positive, g.neutral, g.negative)
                  return { id: g.groupId, label: g.label, value: pct(g.answers, qualityTotal), chip }
                })}
                onClick={() => open('reputation')}
              />
              <SummaryList
                heading="Top objections"
                empty="None found"
                rows={objections.map((g) => ({ id: g.groupId, label: g.label, value: pct(g.answers, objectionTotal) }))}
                onClick={() => open('objections')}
              />
            </div>
          )}
        </CardContent>
      )}
    </Card>
  )
}

/** A ranked list of share-of-answers bars (the Perception tab's own bar look), capped at TOP. */
function SummaryList({ heading, empty, rows, onClick }: {
  heading: string
  empty: string
  rows: { id: string; label: string; value: number; chip?: { tone: React.ComponentProps<typeof Badge>['tone']; label: string } }[]
  onClick: () => void
}) {
  const sorted = [...rows].sort((a, b) => b.value - a.value)
  const max = sorted[0]?.value ?? 0
  return (
    <div className="min-w-0 space-y-2">
      <h4 className="text-xs font-medium text-foreground-secondary">{heading}</h4>
      {sorted.length ? (
        <div className="space-y-1">
          {sorted.map((r) => (
            <BarRow
              key={r.id}
              label={r.label}
              value={r.value}
              max={max}
              display={`${r.value}%`}
              trailing={r.chip && <Badge size="sm" tone={r.chip.tone} className="shrink-0">{r.chip.label}</Badge>}
              onClick={onClick}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  )
}
