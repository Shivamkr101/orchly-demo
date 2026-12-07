import { FaceFrownIcon, FaceSmileIcon, MinusCircleIcon } from '@heroicons/react/24/outline'
import React from 'react'

import { cn } from '@/lib/utils'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/*
 * Sentiment, everywhere, in one form and one palette.
 *
 * The bands and their tones live here and nowhere else: positive is green, neutral grey, negative
 * red, the same three the sentiment charts use (SENTIMENT_COLORS in lib/theme/palette). The score
 * bands match the copy the app shows on its (i) tips: 0-33 negative, 34-66 neutral, 67-100 positive.
 *
 *   SentimentBadge  a table cell or a drawer line: the tone-coloured glyph and the score, with the
 *                   word in the tooltip, so a dense column stays readable
 *   SentimentTag    a labelled chip, where there is room for the word and no score to show
 */

export type SentimentBand = 'positive' | 'neutral' | 'negative'

const BANDS: Record<SentimentBand, { label: string; tone: BadgeTone; Icon: typeof FaceSmileIcon }> = {
  positive: { label: 'Positive', tone: 'green', Icon: FaceSmileIcon },
  neutral: { label: 'Neutral', tone: 'gray', Icon: MinusCircleIcon },
  negative: { label: 'Negative', tone: 'red', Icon: FaceFrownIcon },
}

/** The band a 0-100 score falls in. One mapping, used by every sentiment reading in the app. */
export function sentimentBand(score: number): SentimentBand {
  if (score >= 67) return 'positive'
  if (score >= 34) return 'neutral'
  return 'negative'
}

/** The band of a named sentiment, however the source spells it. */
function sentimentBandOf(name?: string | null): SentimentBand | null {
  const v = String(name ?? '').toLowerCase()
  if (v.startsWith('pos')) return 'positive'
  if (v.startsWith('neg')) return 'negative'
  if (v.startsWith('neu') || v.startsWith('mix')) return 'neutral'
  return null
}

interface SentimentBadgeProps {
  /** 0 to 100. */
  sentiment: number | null
  className?: string
  /** Percentage change. */
  change?: number | null
}

export function SentimentBadge({ sentiment, className = '', change }: SentimentBadgeProps) {
  if (sentiment === null || sentiment === undefined) {
    return <span className="text-sm text-muted-foreground">-</span>
  }

  const band = BANDS[sentimentBand(sentiment)]
  const { Icon } = band

  return (
    <div className={cn('inline-flex items-center gap-1.5', className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={cn('inline-flex', `tone-${band.tone}`)}>
            <Icon className="size-4 text-tone-solid" aria-label={band.label} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{band.label}</TooltipContent>
      </Tooltip>
      <span className="text-sm tabular-nums text-foreground">{Math.round(sentiment)}</span>
      {change !== null && change !== undefined && (
        <Badge size="sm" tone={change > 0 ? 'green' : change < 0 ? 'red' : 'gray'} className="tabular-nums">
          {change > 0 ? '+' : change < 0 ? '-' : ''}
          {Math.abs(change).toFixed(0)}%
        </Badge>
      )}
    </div>
  )
}

/** The labelled form: a tone chip with the word, and the score after it when there is one. */
export function SentimentTag({ sentiment, score }: { sentiment?: string | null; score?: number | null }) {
  const band = sentimentBandOf(sentiment)
  if (!band) return null
  return (
    <Badge tone={BANDS[band].tone}>
      {BANDS[band].label}{score != null ? ` ${Math.round(score * 100)}%` : ''}
    </Badge>
  )
}
