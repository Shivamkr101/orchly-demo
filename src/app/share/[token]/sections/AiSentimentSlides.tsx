'use client'

import { CheckIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { EmptyState } from '@/components/ui/empty-state'
import { Badge } from '@/components/ui/badge'
import { sentimentBand } from '@/components/ui/sentiment-badge'
import { ChartTooltipContent, Donut, SENTIMENT_COLORS } from '@/components/ui/charts'
import { getFaviconUrl } from '@/lib/favicon'
import { Slide } from './Slide'
import type { ReportData } from '../types'

const SCORE_TONE = { positive: 'green', neutral: 'gray', negative: 'red' } as const
const SCORE_LABEL = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' } as const

// Slide 9b: Mention Gap / Citation Whitespace: sources cited in the category where the brand is absent.
export function SlideMentionGap({ brandName, mentionGap, summary }: {
  brandName: string
  mentionGap: NonNullable<ReportData['mentionGap']>
  summary: ReportData['mentionGapSummary']
}) {
  const gaps = (mentionGap || []).slice(0, 5)
  // Headline totals reflect ALL gap pages (from the API), not just the rows shown in the table below.
  const totalSources = summary?.sources ?? gaps.length
  const totalGapCitations = summary?.citations ?? gaps.reduce((sum, g) => sum + (g.count || 0), 0)
  const competitorTerritory = summary?.competitorSources ?? gaps.filter((g) => g.competitorOwned).length

  const prettyUrl = (url: string) => {
    const u = (url || '').replace(/^https?:\/\//, '').replace(/^www\./, '')
    return u.length > 52 ? `${u.slice(0, 52)}…` : u
  }

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Mention Gap</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          Which AI-cited sources don&apos;t mention {brandName}?
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
          High-influence sources that AI cites in your category, but that don&apos;t mention {brandName}. Earning a spot in these is the fastest path to more visibility.
        </p>

        {gaps.length > 0 ? (
          <>
            {/* Stat strip */}
            <div className="flex gap-3 sm:gap-4 mb-3 sm:mb-4 shrink-0">
              <div className="tone-red rounded-lg bg-tone border border-tone-ring px-3 py-2">
                <p className="tone-red text-lg sm:text-xl font-semibold text-tone-fg leading-none">{totalSources}</p>
                <p className="tone-red text-2xs sm:text-xs text-tone-fg/80 mt-1">pages missing you</p>
              </div>
              <div className="rounded-lg bg-subtle border border-border px-3 py-2">
                <p className="text-lg sm:text-xl font-semibold text-foreground leading-none">{totalGapCitations}</p>
                <p className="text-2xs sm:text-xs text-muted-foreground mt-1">AI citations without you</p>
              </div>
              {competitorTerritory > 0 && (
                <div className="tone-amber rounded-lg bg-tone border border-tone-ring px-3 py-2">
                  <p className="tone-amber text-lg sm:text-xl font-semibold text-tone-fg leading-none">{competitorTerritory}</p>
                  <p className="tone-amber text-2xs sm:text-xs text-tone-fg/80 mt-1">are competitor sites</p>
                </div>
              )}
            </div>

            {totalSources > gaps.length && (
              <p className="text-2xs sm:text-xs text-muted-foreground mb-2 shrink-0">
                Showing the {gaps.length} most-cited of {totalSources} pages where {brandName} is absent.
              </p>
            )}

            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2 px-3 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Source</th>
                    <th className="text-center py-2 px-3 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Citations</th>
                    <th className="text-center py-2 px-3 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">{brandName}</th>
                  </tr>
                </thead>
                <tbody>
                  {gaps.map((g, idx) => (
                    <tr key={idx} className="border-b border-border">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={getFaviconUrl(g.domain || '')}
                            alt={g.domain || ''}
                            className="w-6 h-6 rounded-full object-cover bg-background border border-border shrink-0"
                          />
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-foreground truncate block">{g.domain}</span>
                            <span className="text-2xs text-muted-foreground truncate block">{prettyUrl(g.url)}</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className="text-sm font-semibold text-foreground tabular-nums">{g.count}</span>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {g.brandMentioned === false ? (
                          <span className="tone-red inline-flex items-center gap-1 rounded-full bg-tone text-tone-fg text-2xs font-medium px-2 py-0.5">
                            <XMarkIcon className="w-3 h-3" /> Not mentioned
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-selected text-muted-foreground text-2xs font-medium px-2 py-0.5">
                            Not detected
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <div className="tone-green w-12 h-12 rounded-full bg-tone flex items-center justify-center mx-auto mb-3">
                <CheckIcon className="tone-green w-6 h-6 text-tone-fg" />
              </div>
              <p className="text-sm font-medium text-foreground">No major mention gaps found</p>
              <p className="text-xs text-muted-foreground mt-1">{brandName} already appears across the most-cited sources in your category.</p>
            </div>
          </div>
        )}
      </div>
    </Slide>
  )
}

// Slide 10: Sentiment Analysis
export function Slide10({ brandName, sentimentData }: { brandName: string; sentimentData: ReportData['sentimentData'] }) {
  const breakdown = sentimentData?.breakdown || { positive: 0, negative: 0, neutral: 0, total: 0 }
  const avgSentiment = sentimentData?.avgSentiment || 0
  
  const total = breakdown.total || (breakdown.positive + breakdown.negative + breakdown.neutral)
  const positivePercent = total > 0 ? Math.round((breakdown.positive / total) * 100) : 0
  const negativePercent = total > 0 ? Math.round((breakdown.negative / total) * 100) : 0
  const neutralPercent = total > 0 ? Math.round((breakdown.neutral / total) * 100) : 0


  // Pie chart data
  const chartData = [
    { 
      name: 'Positive', 
      value: breakdown.positive, 
      color: SENTIMENT_COLORS.positive,
      percent: positivePercent 
    },
    { 
      name: 'Neutral', 
      value: breakdown.neutral, 
      color: SENTIMENT_COLORS.neutral,
      percent: neutralPercent 
    },
    { 
      name: 'Negative', 
      value: breakdown.negative, 
      color: SENTIMENT_COLORS.negative,
      percent: negativePercent 
    },
  ].filter(item => item.value > 0)

  const sliceTip = (
    <ChartTooltipContent
      hideLabel
      formatter={(v: number, _n: string, item: { payload: { percent: number } }) => `${v} mentions (${item.payload.percent.toFixed(0)}%)`}
    />
  )

  if (total === 0) {
    return (
      <Slide>
        <div className="h-full flex flex-col">
          <p className="text-xs text-muted-foreground uppercase tracking-wider mb-3">Sentiment Analysis</p>
          <h2 className="text-4xl font-semibold text-foreground mb-2">
            How does AI feel about {brandName}?
          </h2>
          <p className="text-base text-muted-foreground mb-8">
            How positively AI answers mention the brand.
          </p>
          <div className="flex-1 flex items-center justify-center">
            <EmptyState variant="section" title="No sentiment yet" />
          </div>
        </div>
      </Slide>
    )
  }

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Sentiment Analysis</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          What sentiment does AI express about {brandName}?
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
          Every mention of {brandName} in an AI answer is read as positive, neutral or negative. The score averages them: positive 100, neutral 50, negative 0.
        </p>

        <div className="flex-1 flex items-center">
          <div className="flex w-full gap-6">
            {/* Left: Sentiment Pie Chart with Legend Below */}
            <div className="flex flex-col items-center justify-center py-6" style={{ width: '45%' }}>
              <Donut
                size="md"
                className="h-60 w-full"
                slices={chartData}
                centre={{ value: Math.round(avgSentiment), label: 'Score' }}
                tooltip={sliceTip}
              />

              {/* Sentiment Legend Below Chart - Single Row */}
              <div className="w-full mt-4 flex items-center justify-center gap-4 flex-wrap">
                {chartData.map((item) => (
                  <div key={item.name} className="flex items-center gap-2">
                    <div 
                      className="w-3 h-3 rounded-full shrink-0" 
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-xs text-foreground-secondary">{item.name}</span>
                    <span className="text-xs font-semibold text-foreground">{item.value}</span>
                    <span className="text-xs text-muted-foreground">({item.percent.toFixed(0)}%)</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: what the score means */}
            <div className="py-6 flex items-center" style={{ width: '55%' }}>
              <div className="w-full space-y-4">
                <div className="flex items-baseline gap-3">
                  <span className="text-4xl tabular-nums text-foreground">{Math.round(avgSentiment)}</span>
                  <Badge tone={SCORE_TONE[sentimentBand(avgSentiment)]}>{SCORE_LABEL[sentimentBand(avgSentiment)]}</Badge>
                </div>
                <p className="text-sm text-foreground-secondary">
                  {positivePercent}% of mentions recommend or praise {brandName}, {negativePercent}% criticise it or list drawbacks,
                  and {neutralPercent}% mention it without taking a side. 50 is neutral.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Slide>
  )
}
