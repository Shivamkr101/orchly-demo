'use client'

import { EmptyState } from '@/components/ui/empty-state'
import { ChartLegend, ChartTooltipContent, Donut, SENTIMENT_COLORS, formatValue } from '@/components/ui/charts'
import { cn } from '@/lib/utils'
import { Slide } from './Slide'
import type { SocialListeningData } from '../types'

export function SocialOverviewSlide({ brandName, data }: { brandName: string; data: SocialListeningData }) {
  const { summary, mentionTypeBreakdown, platformBreakdown } = data
  const total = summary.totalMentions || 1

  const sentimentData = [
    { name: 'Positive', value: summary.positive, color: SENTIMENT_COLORS.positive },
    { name: 'Negative', value: summary.negative, color: SENTIMENT_COLORS.negative },
    { name: 'Neutral', value: summary.neutral, color: SENTIMENT_COLORS.neutral },
  ].filter(d => d.value > 0)

  const mentionTypeData = Object.entries(mentionTypeBreakdown || {}).map(([type, count]) => ({
    type: type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
    count: count as number,
  })).sort((a, b) => b.count - a.count)

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2">Social Listening</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-2 sm:mb-4">
          {brandName}&apos;s Social Mentions
        </h2>

        {/* Summary metrics */}
        <div className="grid grid-cols-4 gap-4 mb-4 sm:mb-6 shrink-0">
          {[
            { label: 'Total Mentions', value: summary.totalMentions, color: 'text-interactive' },
            { label: 'Positive', value: summary.positive, color: 'tone-green text-tone-fg' },
            { label: 'Negative', value: summary.negative, color: 'tone-red text-tone-solid' },
            { label: 'Neutral', value: summary.neutral, color: 'text-muted-foreground' },
          ].map((metric, i) => (
            <div key={i} className="bg-subtle rounded-lg p-3 sm:p-4 text-center">
              <p className="text-xs text-muted-foreground mb-1">{metric.label}</p>
              <p className={cn("text-lg sm:text-2xl font-semibold", metric.color)}>{metric.value}</p>
            </div>
          ))}
        </div>

        <div className="flex-1 grid grid-cols-2 gap-6 min-h-0">
          {/* Sentiment pie chart */}
          <div className="flex flex-col items-center min-h-0">
            <h3 className="text-sm font-semibold text-foreground-secondary mb-2 self-start">Sentiment Breakdown</h3>
            <div className="flex-1 min-h-0 w-full" style={{ minHeight: '160px' }}>
              <Donut
                size="md"
                className="h-full"
                slices={sentimentData}
                label="Social mentions by sentiment"
                tooltip={<ChartTooltipContent hideLabel formatter={(v: number) => formatValue(v, 'integer')} />}
              />
              <ChartLegend className="mt-2 justify-center" items={sentimentData.map((d) => ({ key: d.name, label: d.name, color: d.color, share: (d.value / total) * 100 }))} />
            </div>
          </div>

          {/* Mention types */}
          <div className="flex flex-col min-h-0">
            <h3 className="text-sm font-semibold text-foreground-secondary mb-2">Mention Types</h3>
            <div className="space-y-2">
              {mentionTypeData.slice(0, 5).map((mt, i) => (
                <div key={i}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-foreground-secondary">{mt.type}</span>
                    <span className="font-semibold text-foreground">{mt.count}</span>
                  </div>
                  <div className="w-full bg-selected rounded-full h-2">
                    <div
                      className="bg-interactive h-2 rounded-full transition-all"
                      style={{ width: `${Math.min((mt.count / total) * 100, 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Platform breakdown */}
            {Object.keys(platformBreakdown || {}).length > 0 && (
              <div className="mt-4">
                <h3 className="text-sm font-semibold text-foreground-secondary mb-2">By Platform</h3>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(platformBreakdown || {}).map(([platform, count]) => (
                    <div key={platform} className="px-3 py-1.5 bg-subtle rounded-lg border border-border text-xs">
                      <span className="capitalize font-medium text-foreground-secondary">{platform}</span>
                      <span className="ml-2 font-semibold text-foreground">{count as number}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Slide>
  )
}

export function SocialTopMentionsSlide({ data }: { data: SocialListeningData }) {
  const { topMentions } = data

  const getSentimentColor = (sentiment: string) => {
    if (sentiment === 'positive') return 'tone-green bg-tone text-tone-fg border-tone-ring'
    if (sentiment === 'negative') return 'tone-red bg-tone text-tone-fg border-tone-ring'
    return 'bg-selected text-foreground-secondary border-border'
  }

  const truncate = (text: string, len: number) => text.length > len ? text.substring(0, len) + '...' : text

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2">Social Listening</p>
        <h2 className="text-lg sm:text-xl md:text-2xl font-semibold text-foreground mb-3 sm:mb-4">
          Top Social Mentions
        </h2>

        <div className="flex-1 overflow-hidden space-y-2">
          {(topMentions || []).slice(0, 6).map((mention, i) => (
            <div key={i} className="flex items-start gap-3 p-3 bg-subtle rounded-lg border border-border">
              <div className="shrink-0 mt-0.5">
                <div className={cn(
                  "w-6 h-6 rounded flex items-center justify-center text-primary-foreground text-2xs font-semibold",
                  mention.platform === 'reddit' ? "tone-orange bg-tone-solid" : mention.platform === 'youtube' ? "tone-red bg-tone-solid" : "bg-interactive"
                )}>
                  {mention.platform === 'reddit' ? 'R' : mention.platform === 'youtube' ? 'Y' : 'S'}
                </div>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-semibold text-foreground truncate">{truncate(mention.title || 'Untitled', 60)}</span>
                  {mention.sentiment && (
                    <span className={cn("text-2xs px-1.5 py-0.5 rounded border shrink-0", getSentimentColor(mention.sentiment))}>
                      {mention.sentiment}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-2xs text-muted-foreground">
                  {mention.subreddit && <span>r/{mention.subreddit}</span>}
                  <span>by {mention.author}</span>
                  {mention.score > 0 && <span>{mention.score} upvotes</span>}
                  {mention.numComments > 0 && <span>{mention.numComments} comments</span>}
                </div>
              </div>
            </div>
          ))}

          {(!topMentions || topMentions.length === 0) && (
            <EmptyState variant="section" title="No social mentions in this period" />
          )}
        </div>
      </div>
    </Slide>
  )
}
