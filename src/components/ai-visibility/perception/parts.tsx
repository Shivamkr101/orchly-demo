'use client'

import React from 'react'
import Image from 'next/image'
import { formatDistanceToNowStrict } from 'date-fns'
import { InformationCircleIcon } from '@heroicons/react/16/solid'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SENTIMENT_COLORS } from '@/lib/theme/palette'
import { platformLogo, platformName } from '@/lib/platforms'
import { getBrandFavicon } from '@/lib/favicon'
import { cn } from '@/lib/utils'
import type { TrackedBrand } from './use-perception'

/*
 * The small pieces every Perception view draws the same way: the tone split, the prompt-type and
 * source-type chips, a verdict, platform marks, a brand mark.
 */

/** Positive / neutral / negative as one thin bar, widths by count. */
export function ToneBar({ positive, neutral, negative, className }: { positive: number; neutral: number; negative: number; className?: string }) {
  const total = positive + neutral + negative
  if (!total) return <span className={cn('block h-1.5 w-16 rounded-full bg-muted', className)} />
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('flex h-1.5 w-16 overflow-hidden rounded-full bg-muted', className)}>
          <span style={{ width: pct(positive), background: SENTIMENT_COLORS.positive }} />
          <span style={{ width: pct(neutral), background: 'var(--border-strong)' }} />
          <span style={{ width: pct(negative), background: SENTIMENT_COLORS.negative }} />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {Math.round((positive / total) * 100)}% positive · {Math.round((neutral / total) * 100)}% neutral · {Math.round((negative / total) * 100)}% negative
      </TooltipContent>
    </Tooltip>
  )
}

/** The tone of a group in words, when a chip reads better than a bar. */
export function toneChip(positive: number, neutral: number, negative: number): { tone: BadgeTone; label: string } {
  const total = positive + neutral + negative
  if (!total) return { tone: 'gray', label: 'No tone' }
  const pos = positive / total
  const neg = negative / total
  if (neg >= 0.3) return { tone: 'red', label: `${Math.round(neg * 100)}% negative` }
  if (pos >= 0.6) return { tone: 'green', label: `${Math.round(pos * 100)}% positive` }
  return { tone: 'gray', label: 'Mixed' }
}

export const PROMPT_TYPE_META: Record<string, { label: string; tone: BadgeTone; hint: string }> = {
  evaluate: { label: 'Evaluate', tone: 'blue', hint: 'Strengths and weaknesses of one brand, asked the same way for every brand' },
  objection: { label: 'Objection', tone: 'red', hint: 'Why a buyer might not choose the brand' },
  head_to_head: { label: 'Head to head', tone: 'purple', hint: 'Your brand against one competitor, for a real use case' },
  best_for: { label: 'Best for', tone: 'cyan', hint: 'Which product is best for one quality, without naming any brand' },
  fact: { label: 'Fact', tone: 'amber', hint: 'A question whose answer depends on one of your Brand Brain facts' },
}

export function PromptTypeBadge({ type }: { type: string }) {
  const m = PROMPT_TYPE_META[type] ?? { label: type, tone: 'gray' as BadgeTone }
  return <Badge tone={m.tone}>{m.label}</Badge>
}

const SOURCE_TYPE_META: Record<string, { label: string; tone: BadgeTone }> = {
  owned: { label: 'Yours', tone: 'blue' },
  competitor: { label: 'Competitor', tone: 'orange' },
  earned: { label: 'Third-party', tone: 'gray' },
}

export function SourceTypeBadge({ type }: { type: string }) {
  const m = SOURCE_TYPE_META[type] ?? SOURCE_TYPE_META.earned
  return <Badge tone={m.tone} size="sm">{m.label}</Badge>
}

const VERDICT_META: Record<string, { label: string; tone: BadgeTone }> = {
  contradicted: { label: 'Contradicted', tone: 'red' },
  supported: { label: 'Supported', tone: 'green' },
  dismissed: { label: 'Marked correct', tone: 'gray' },
  unrelated: { label: 'No fact covers it', tone: 'gray' },
}

export function VerdictBadge({ verdict }: { verdict: string | null | undefined }) {
  const m = VERDICT_META[verdict ?? 'unrelated'] ?? VERDICT_META.unrelated
  return <Badge tone={m.tone}>{m.label}</Badge>
}

export function PlatformMarks({ platforms, max = 4 }: { platforms: string[]; max?: number }) {
  const shown = platforms.slice(0, max)
  return (
    <span className="flex items-center -space-x-1">
      {shown.map((p) => (
        <Tooltip key={p}>
          <TooltipTrigger asChild>
            <span className="rounded-full bg-background p-px ring-1 ring-background">
              <Image src={platformLogo(p)} alt={platformName(p)} width={16} height={16} className="rounded-full" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{platformName(p)}</TooltipContent>
        </Tooltip>
      ))}
      {platforms.length > max && <span className="pl-2 text-xs text-muted-foreground">+{platforms.length - max}</span>}
    </span>
  )
}

export function BrandMark({ brand, size = 16 }: { brand: Pick<TrackedBrand, 'name' | 'domain'>; size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={getBrandFavicon(brand.name, brand.domain)} alt="" width={size} height={size} className="shrink-0 rounded-sm" />
  )
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const d = new Date(iso.includes('T') || iso.endsWith('Z') ? iso : `${iso.replace(' ', 'T')}Z`)
  if (Number.isNaN(d.getTime())) return '-'
  return `${formatDistanceToNowStrict(d)} ago`
}

export const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0)

/**
 * One row of a horizontal bar list: the label rides on a grey bar whose length is the value, the
 * number sits on the right. The one bar-list look for attributes and objections.
 */
export function BarRow({
  label, value, max, display, trailing, onClick, active,
}: {
  label: React.ReactNode
  value: number
  max: number
  display: React.ReactNode
  trailing?: React.ReactNode
  onClick?: () => void
  active?: boolean
}) {
  const w = max > 0 ? Math.max(4, (value / max) * 100) : 0
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-lg text-left text-sm',
        onClick && 'cursor-pointer',
      )}
    >
      <span className="relative block h-8 min-w-0">
        <span
          className={cn('absolute inset-y-0 left-0 rounded-md bg-selected transition-colors group-hover:bg-border', active && 'bg-border')}
          style={{ width: `${w}%` }}
        />
        <span className="relative flex h-8 min-w-0 items-center gap-2 px-2.5">
          <span className="truncate text-foreground">{label}</span>
          {trailing}
        </span>
      </span>
      <span className="w-12 text-right tabular-nums text-foreground">{display}</span>
    </button>
  )
}

/**
 * A quality benchmarked against competitors: it has its own weekly best-for question (no brand in
 * it), so brands can be ranked on it. The tooltip says so, since "Tracked" alone does not.
 */
export function TrackedBadge({ size = 'sm', label = 'Tracked' }: { size?: 'sm' | 'md'; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-help" onClick={(e) => e.stopPropagation()}>
          <Badge tone="blue" size={size}>{label}<InformationCircleIcon /></Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        <div className="mb-1 font-medium">Tracked</div>
        <div>A quality you chose to measure. AI is asked who is best for it, so you are ranked against competitors in Who AI names first.</div>
        <div className="mt-1.5 border-t border-border-inverse pt-1.5">
          <div className="mb-1 font-medium">No tag</div>
          <div>A quality AI brought up on its own. Counted here, not ranked.</div>
        </div>
        <div className="mt-1.5 text-inverse-foreground/70">Add one in Manage qualities.</div>
      </TooltipContent>
    </Tooltip>
  )
}
