'use client'

/** The building blocks of the organic overview cards: ranked lists, the device donut, card chrome, trend helpers. */
import React, { useState } from 'react'
import { ArrowsPointingOutIcon, ArrowTopRightOnSquareIcon, CheckIcon, ClipboardDocumentIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { SegmentedControl } from '@/components/ui/segmented'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Donut, seriesColor } from '@/components/ui/charts'
import { cn } from '@/lib/utils'
import { type DimensionRow, type GscTrend } from '../gsc/useGscData'
import { type BingDimRow, type CombinedRow, type GaDimRow, type OrganicFilters } from '../report/useOrganicData'
import { TrendBadge, fmt } from '../shared/tableCells'
import { toPath } from '../shared/metricColumns'
import { countryFlag, countryName } from './countries'

export type CardKey = 'query' | 'page' | 'source' | 'channel' | 'country' | 'device' | 'events'
export type PickDim = 'query' | 'page' | 'country' | 'device' | 'source' | 'channel' | 'branded'

export const TOP_N = 7

export interface Col<R> {
  label: string; value: (r: R) => number | null | undefined; change?: (r: R) => number | null | undefined; format?: (v: number) => string
  /** A column of text (a date) instead of a number; `value` is then unused. */
  text?: (r: R) => string | null | undefined
}
export interface Item<R> { key: string; label: React.ReactNode; text: string; raw: R; meta?: React.ReactNode }
export type RowKind = 'keyword' | 'page' | 'plain'

/** Copy, and (for keywords) search on Google or (for pages) open the page. Shown on row hover. */
function RowActions({ text, kind, href }: { text: string; kind: RowKind; href?: string }) {
  const [copied, setCopied] = useState(false)
  if (kind === 'plain') return null
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation()
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) })
  }
  const link = kind === 'keyword' ? `https://www.google.com/search?q=${encodeURIComponent(text)}` : href
  const linkLabel = kind === 'keyword' ? 'Search on Google' : 'Open page'
  return (
    <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
      {link && (
        <Button asChild variant="ghost" size="icon-xs" title={linkLabel} aria-label={linkLabel}>
          <a href={link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            {kind === 'keyword' ? <MagnifyingGlassIcon /> : <ArrowTopRightOnSquareIcon />}
          </a>
        </Button>
      )}
      <Button variant="ghost" size="icon-xs" title="Copy" aria-label="Copy" onClick={copy}>
        {copied ? <CheckIcon /> : <ClipboardDocumentIcon />}
      </Button>
    </span>
  )
}

export function CardShell({ title, info, count, onExpand, actions, className, children }: {
  title: string; info?: string; count?: string; onExpand?: () => void; actions?: React.ReactNode; className?: string; children: React.ReactNode
}) {
  return (
    <Card className={cn('flex min-w-0 flex-col', className)}>
      <CardHeader
        tight
        actions={(actions || onExpand) && (
          <>
            {actions}
            {onExpand && (
              <Button variant="ghost" size="icon-sm" onClick={onExpand} title="Open full table" aria-label={`Open full ${title.toLowerCase()} table`}>
                <ArrowsPointingOutIcon />
              </Button>
            )}
          </>
        )}
      >
        <CardTitle info={info}>
          {title}
          {count && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{count}</span>}
        </CardTitle>
      </CardHeader>
      <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">{children}</div>
    </Card>
  )
}

export function LoadingRows({ cols }: { cols: number }) {
  return (
    <div className="flex flex-col gap-4 pt-2">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4">
          <Skeleton className="h-4 flex-1" />
          {Array.from({ length: cols }).map((__, j) => <Skeleton key={j} className="h-4 w-12" />)}
        </div>
      ))}
    </div>
  )
}

/**
 * A ranked list: the name with a bar for its share of the top row, then a few numbers, each with
 * its change on the period before. Clicking a row filters the page to it.
 */
export function RankedList<R>({ items, cols, kind, loading, empty, onPick, barColor, hrefFor, barOf }: {
  items: Item<R>[]; cols: Col<R>[]; kind: RowKind; loading: boolean; empty: string
  onPick?: (item: Item<R>) => void; barColor?: string; hrefFor?: (item: Item<R>) => string | undefined
  /** What the bar measures. Default: the first column. */
  barOf?: (r: R) => number | null | undefined
}) {
  const bar = barOf ?? cols[0].value
  if (loading && items.length === 0) return <LoadingRows cols={cols.length} />
  if (items.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">{empty}</p>
  const max = Math.max(...items.map((it) => bar(it.raw) ?? 0), 1)
  const grid = { gridTemplateColumns: `minmax(0,1fr) repeat(${cols.length}, 4.75rem)` }
  return (
    <div className={cn('flex flex-col', loading && 'opacity-60 transition-opacity')}>
      <div className="grid items-end gap-x-3 pb-1 text-xs text-muted-foreground" style={grid}>
        <span />
        {cols.map((c) => <span key={c.label} className="text-right">{c.label}</span>)}
      </div>
      {items.map((it) => {
        const share = ((bar(it.raw) ?? 0) / max) * 100
        const Name = onPick ? 'button' : 'span'
        return (
          <div key={it.key} className="group/row grid items-center gap-x-3 py-1" style={grid}>
            {/* The share is a soft fill behind the name, not a track under it: a column of full-width
                bars read as progress bars, a tinted row reads as a ranked list. */}
            <div className="relative flex min-w-0 items-center gap-1 rounded-md px-2 py-1.5">
              <div
                aria-hidden
                className={cn('absolute inset-y-0 left-0 rounded-md', !barColor && 'bg-selected')}
                style={{ width: `${Math.max(share, 2)}%`, ...(barColor ? { background: `color-mix(in oklab, ${barColor} 16%, transparent)` } : {}) }}
              />
              <Name
                {...(onPick ? { type: 'button' as const, onClick: () => onPick(it), title: 'Filter the page to this' } : {})}
                className={cn('relative min-w-0 truncate text-left text-sm text-foreground', onPick && 'hover:text-interactive hover:underline')}
              >
                {it.label}
              </Name>
              <span className="relative flex"><RowActions text={it.text} kind={kind} href={hrefFor?.(it)} /></span>
              {it.meta && <span className="relative ml-auto shrink-0 pl-2 text-xs text-muted-foreground">{it.meta}</span>}
            </div>
            {cols.map((c) => {
              if (c.text) {
                const t = c.text(it.raw)
                return <span key={c.label} className={cn('text-right text-sm tabular-nums', t ? 'text-foreground' : 'text-muted-foreground')}>{t ?? '–'}</span>
              }
              const v = c.value(it.raw)
              return (
                <div key={c.label} className="flex flex-col items-end text-sm tabular-nums">
                  <span className={v == null ? 'text-muted-foreground' : 'text-foreground'}>{v == null ? '–' : (c.format ?? fmt)(v)}</span>
                  {v != null && c.change && <span className="text-xs leading-4"><TrendBadge change={c.change(it.raw)} /></span>}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

/** Devices as a donut with its legend beside it; a legend row filters like a list row. */
export function DeviceDonut<R>({ items, metric, metricLabel, change, loading, onPick }: {
  items: Item<R>[]; metric: (r: R) => number | null | undefined; metricLabel: string
  change?: (r: R) => number | null | undefined; loading: boolean; onPick?: (item: Item<R>) => void
}) {
  if (loading && items.length === 0) return <div className="flex items-center gap-6 py-4"><Skeleton className="size-52 rounded-full" /><div className="flex flex-1 flex-col gap-3"><Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4" /></div></div>
  if (items.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">No devices for this period</p>
  const total = items.reduce((s, it) => s + (metric(it.raw) ?? 0), 0)
  const slices = items.map((it, i) => ({ name: it.text, value: metric(it.raw) ?? 0, color: seriesColor(i) }))
  return (
    <div className="flex flex-1 flex-wrap items-center gap-6 py-2">
      <Donut className="size-52 shrink-0" size="md" label={`${metricLabel} by device`} slices={slices} centre={{ value: fmt(total), label: metricLabel }} />
      <div className="flex min-w-48 flex-1 flex-col gap-3">
        {items.map((it, i) => {
          const v = metric(it.raw) ?? 0
          return (
            <button key={it.key} type="button" disabled={!onPick} onClick={() => onPick?.(it)} title={onPick ? 'Filter the page to this' : undefined}
              className="flex items-center gap-3 rounded-md text-left enabled:hover:bg-hover -mx-2 px-2 py-1">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColor(i) }} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm capitalize text-foreground">{it.label}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                  {fmt(v)} {metricLabel.toLowerCase()} {change && <TrendBadge change={change(it.raw)} />}
                </span>
              </span>
              <span className="text-lg tabular-nums text-foreground">{total ? Math.round((v / total) * 100) : 0}%</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* Ranked rows share one neutral grey fill, whatever the platform, so the fill reads as "share" and never
   as a product colour. Only New / Lost rankings tint green / red, because there the colour is the point.
   undefined = the grey of the segmented-control track (bg-selected). */
export const ROW_FILL: string | undefined = undefined

export const gscCols: Col<DimensionRow>[] = [
  { label: 'Clicks', value: (r) => r.clicks, change: (r) => r.clicks_change },
  { label: 'Impr.', value: (r) => r.impressions, change: (r) => r.impressions_change },
]
export const bingCols: Col<BingDimRow>[] = [
  { label: 'Clicks', value: (r) => r.clicks, change: (r) => r.clicks_change },
  { label: 'Impr.', value: (r) => r.impressions, change: (r) => r.impressions_change },
]
export const gaCols: Col<GaDimRow>[] = [
  { label: 'Sessions', value: (r) => r.sessions, change: (r) => r.sessions_change },
  { label: 'Key events', value: (r) => r.conversions, change: (r) => r.conversions_change },
]
export const combinedPageCols: Col<CombinedRow>[] = [
  { label: 'Clicks', value: (r) => r.clicks, change: (r) => r.clicks_change },
  { label: 'Impr.', value: (r) => r.impressions, change: (r) => r.impressions_change },
  { label: 'Sessions', value: (r) => r.sessions, change: (r) => r.sessions_change },
  { label: 'Key events', value: (r) => r.conversions, change: (r) => r.conversions_change },
]
export const combinedCols: Col<CombinedRow>[] = [
  { label: 'Clicks', value: (r) => r.clicks, change: (r) => r.clicks_change },
  { label: 'Sessions', value: (r) => r.sessions, change: (r) => r.sessions_change },
]

export const GA_LABELS = new Set(['Sessions', 'Key events'])

export const isAlpha3 = (v: string) => /^[a-z]{3}$/i.test(v)
function labelFor(card: CardKey, v: string): React.ReactNode {
  if (card === 'page') return toPath(v)
  if (card === 'country') {
    const flag = countryFlag(v)
    return <span className="inline-flex items-center gap-2">{flag && <span aria-hidden>{flag}</span>}{countryName(v)}</span>
  }
  return v || '(not set)'
}
const textFor = (card: CardKey, v: string) => (card === 'page' ? toPath(v) : card === 'country' ? countryName(v) : v)
export const toItems = <R,>(card: CardKey, rows: R[], keyOf: (r: R) => string): Item<R>[] =>
  rows.slice(0, TOP_N).map((r) => ({ key: keyOf(r), label: labelFor(card, keyOf(r)), text: textFor(card, keyOf(r)), raw: r }))

export const pageHref = (v: string) => (/^https?:\/\//.test(v) ? v : undefined)
export const countLabel = (n: number | undefined, noun: string) => (n ? `${n.toLocaleString()} ${noun}` : undefined)

export interface CardProps {
  workspaceSlug: string
  filters: OrganicFilters
  onPick: (dim: PickDim, value: string) => void
  onExpand: (card: CardKey, grouped?: boolean) => void
  className?: string
}

export const CARD_TITLE: Record<CardKey, string> = { query: 'Keywords', page: 'Pages', source: 'Sources', channel: 'Channels', country: 'Countries', device: 'Devices', events: 'Events' }
export const CARD_NOUN: Record<CardKey, string> = { query: 'keywords', page: 'pages', source: 'sources', channel: 'channels', country: 'countries', device: 'devices', events: 'events' }

const TREND_OPTIONS: { value: GscTrend; label: string }[] = [
  { value: 'highest', label: 'All' }, { value: 'growing', label: 'Growing' }, { value: 'declining', label: 'Declining' },
]
/* Growing / Declining keep only rows that actually moved that way, ranked by the absolute change in clicks. */
export const movedWay = (trend: GscTrend) => (r: DimensionRow) => {
  if (trend === 'highest') return true
  const d = r.clicks_delta ?? (r.clicks_change != null ? r.clicks_change : 0)
  return trend === 'growing' ? d > 0 : d < 0
}

/*
 * Growing / Declining done in the browser, for the endpoints that cannot rank by change themselves
 * (Analytics, Combined, groups). Each row carries its percent change; the absolute change is worked
 * back from it, so a page that gained 400 sessions outranks one that went from 2 to 6. A row with no
 * previous value (change null) is new, so all of it counts as growth.
 */
export const absChange = (v: number | null | undefined, pct: number | null | undefined) => {
  if (v == null) return 0
  if (pct == null) return v
  return v - v / (1 + pct / 100)
}
export function byTrend<R>(rows: R[], trend: GscTrend, delta: (r: R) => number): R[] {
  if (trend === 'highest') return rows
  const sign = trend === 'growing' ? 1 : -1
  return rows.filter((r) => delta(r) * sign > 0).sort((a, b) => sign * (delta(b) - delta(a)))
}
/** The card header's switch. */
export const TrendSwitch = ({ value, onChange }: { value: GscTrend; onChange: (t: GscTrend) => void }) => (
  <SegmentedControl size="sm" value={value} onChange={onChange} options={TREND_OPTIONS} />
)
export const trendEmpty = (trend: GscTrend, noun: string, measure: string) =>
  trend === 'growing' ? `No ${noun} gained ${measure} this period` : trend === 'declining' ? `No ${noun} lost ${measure} this period` : `No ${noun} for this period`

