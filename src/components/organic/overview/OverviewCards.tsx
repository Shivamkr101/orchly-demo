'use client'

/*
 * The organic dashboard's widget grid: every dimension at once as a card of its top rows. Clicking a
 * row filters the page; expand opens the full table (OrganicTrafficView's focused mode). The cards
 * read the same queries at the same default view as the full tables, so expanding hits a warm cache.
 */
import React, { useMemo, useState } from 'react'
import { PlusIcon, TagIcon } from '@heroicons/react/24/outline'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState } from '@/components/ui/empty-state'
import { InfoTip } from '@/components/ui/info-tip'
import { Button } from '@/components/ui/button'
import { Donut, OTHER_COLOR, seriesColor } from '@/components/ui/charts'
import { useQuery } from '@tanstack/react-query'
import { sample, useSample, useSampleMode } from '@/lib/edition/sample'
import { getJson } from '@/lib/http'
import { keepPreviousIf, qs, useOverviewPending } from '../shared/queries'
import { cn } from '@/lib/utils'
import { DEFAULT_DIMENSION_VIEW, filtersToParams, useGscDimension, useGscGroup, type DimensionRow, type GroupRow, type GscTrend } from '../gsc/useGscData'
import { DEFAULT_GA_DIMENSION_VIEW, DEFAULT_GA_EVENTS_VIEW, useBingDimension, useCombinedDimension, useCombinedGroup, useGaDimension, useGaEvents, useGaGroup, brandSplitKey, brandTermsKey, type CombinedGroupRow, type CombinedRow, type GaDimRow, type GaGroupRow, type OrganicFilters } from '../report/useOrganicData'
import type { Platform } from '../report/metrics'
import { TrendBadge, fmt, fmtPos } from '../shared/tableCells'
import { toPath } from '../shared/metricColumns'
import { ALL_ROWS } from '../shared/tableSearch'
import { BrandTermsDialog, ClusterDialog, GroupDialog, useOrganicSettings, type Rule } from './segments'
import { TOP_N, Col, Item, CardShell, LoadingRows, RankedList, DeviceDonut, ROW_FILL, gscCols, bingCols, gaCols, combinedPageCols, combinedCols, GA_LABELS, isAlpha3, toItems, pageHref, countLabel, CardProps, CARD_TITLE, CARD_NOUN, movedWay, absChange, byTrend, TrendSwitch, trendEmpty } from './card-parts'
export type { CardKey, PickDim } from './card-parts'

function GscCard({ card, workspaceSlug, filters, onPick, onExpand, className }: CardProps & { card: 'query' | 'page' | 'country' | 'device' }) {
  const [trend, setTrend] = useState<GscTrend>('highest')
  const trendable = card !== 'device'
  const q = useGscDimension(workspaceSlug, filters, { dimension: card, ...DEFAULT_DIMENSION_VIEW, ...(trendable && trend !== 'highest' ? { trend } : {}) })
  const items = toItems(card, (q.data?.rows ?? []).filter(movedWay(trend)), (r) => r.dim)
  const pick = (it: Item<DimensionRow>) => onPick(card, it.raw.dim)
  const noun = CARD_NOUN[card]
  return (
    <CardShell
      title={CARD_TITLE[card]}
     
      count={countLabel(q.data?.total, noun)}
      onExpand={() => onExpand(card)}
      className={className}
      actions={trendable && <TrendSwitch value={trend} onChange={setTrend} />}
    >
      {card === 'device'
        ? <DeviceDonut items={items} metric={(r) => r.clicks} metricLabel="Clicks" change={(r) => r.clicks_change} loading={q.isFetching} onPick={pick} />
        : <RankedList items={items} cols={gscCols} kind={card === 'query' ? 'keyword' : card === 'page' ? 'page' : 'plain'} loading={q.isFetching}
            empty={trend === 'growing' ? `No ${noun} gained clicks this period` : trend === 'declining' ? `No ${noun} lost clicks this period` : `No ${noun} for this period`}
            onPick={pick} barColor={ROW_FILL} hrefFor={(it) => pageHref(it.raw.dim)} />}
    </CardShell>
  )
}

function BingCard({ card, workspaceSlug, filters, onPick, onExpand, className }: CardProps & { card: 'query' | 'page' }) {
  const [trend, setTrend] = useState<GscTrend>('highest')
  const q = useBingDimension(workspaceSlug, filters, { dim: card })
  // Bing returns up to 200 rows at once, so Growing / Declining rank them all in the browser.
  const rows = byTrend(q.data?.rows ?? [], trend, (r) => absChange(r.clicks, r.clicks_change))
  const items = toItems(card, rows, (r) => String(r[card]))
  return (
    <CardShell title={CARD_TITLE[card]} count={countLabel(q.data?.rows?.length, CARD_NOUN[card])} onExpand={() => onExpand(card)} className={className}
      actions={<TrendSwitch value={trend} onChange={setTrend} />}>
      <RankedList items={items} cols={bingCols} kind={card === 'query' ? 'keyword' : 'page'} loading={q.isFetching}
        empty={trend === 'highest' ? 'No Bing data yet' : trendEmpty(trend, CARD_NOUN[card], 'clicks')} onPick={(it) => onPick(card, it.key)} barColor={ROW_FILL} hrefFor={(it) => pageHref(it.key)} />
    </CardShell>
  )
}

function GaCard({ card, workspaceSlug, filters, onPick, onExpand, className }: CardProps & { card: 'page' | 'source' | 'channel' | 'country' | 'device' }) {
  const [trend, setTrend] = useState<GscTrend>('highest')
  const trendable = card !== 'device'
  // Growing / Declining rank in the browser, so they load every row the API gives (up to ALL_ROWS).
  const q = useGaDimension(workspaceSlug, filters, { dimension: card, ...DEFAULT_GA_DIMENSION_VIEW, ...(trend !== 'highest' ? { pageSize: ALL_ROWS } : {}) })
  const items = toItems(card, byTrend(q.data?.rows ?? [], trend, (r) => absChange(r.sessions, r.sessions_change)), (r) => r.dim)
  // GA reports countries by name, and the page filter takes ISO codes; only a code can filter.
  const pickable = (v: string) => card !== 'country' || isAlpha3(v)
  const pick = (it: Item<GaDimRow>) => { if (pickable(it.raw.dim)) onPick(card, it.raw.dim) }
  const title = card === 'page' ? 'Landing pages' : CARD_TITLE[card]
  return (
    <CardShell title={title} count={countLabel(q.data?.total, CARD_NOUN[card])} onExpand={() => onExpand(card)} className={className}
      actions={trendable && <TrendSwitch value={trend} onChange={setTrend} />}>
      {card === 'device'
        ? <DeviceDonut items={items} metric={(r) => r.sessions} metricLabel="Sessions" change={(r) => r.sessions_change} loading={q.isFetching} onPick={pick} />
        : <RankedList items={items} cols={gaCols} kind={card === 'page' ? 'page' : 'plain'} loading={q.isFetching}
            empty={trendEmpty(trend, CARD_NOUN[card], 'sessions')} onPick={card === 'country' && !items.some((it) => isAlpha3(it.raw.dim)) ? undefined : pick}
            barColor={ROW_FILL} hrefFor={(it) => pageHref(it.raw.dim)} />}
    </CardShell>
  )
}

function CombinedCard({ card, workspaceSlug, filters, onPick, onExpand, className, hasGa = true }: CardProps & { card: 'page' | 'country' | 'device'; hasGa?: boolean }) {
  const [trend, setTrend] = useState<GscTrend>('highest')
  const trendable = card !== 'device'
  const q = useCombinedDimension(workspaceSlug, filters, { dimension: card, ...DEFAULT_DIMENSION_VIEW, ...(trend !== 'highest' ? { pageSize: ALL_ROWS } : {}) })
  // Ranked on search clicks; a row Search Console never saw falls back to its sessions.
  const delta = (r: CombinedRow) => (r.clicks != null ? absChange(r.clicks, r.clicks_change) : absChange(r.sessions, r.sessions_change))
  const items = toItems(card, byTrend((q.data?.rows ?? []) as CombinedRow[], trend, delta), (r) => r.dim)
  const pick = (it: Item<CombinedRow>) => onPick(card, it.raw.dim)
  return (
    <CardShell title={CARD_TITLE[card]} count={countLabel(q.data?.total, CARD_NOUN[card])} onExpand={() => onExpand(card)} className={className}
      actions={trendable && <TrendSwitch value={trend} onChange={setTrend} />}>
      {card === 'device'
        ? <DeviceDonut items={items} metric={(r) => r.clicks} metricLabel="Clicks" change={(r) => r.clicks_change} loading={q.isFetching} onPick={pick} />
        : <RankedList items={items} cols={(card === 'page' ? combinedPageCols : combinedCols).filter((c) => hasGa || !GA_LABELS.has(c.label))} kind={card === 'page' ? 'page' : 'plain'} loading={q.isFetching}
            empty={trendEmpty(trend, CARD_NOUN[card], 'clicks')} onPick={pick} barColor={ROW_FILL} hrefFor={(it) => pageHref(it.raw.dim)} />}
    </CardShell>
  )
}

function EventsCard({ workspaceSlug, filters, onExpand, className }: CardProps) {
  const q = useGaEvents(workspaceSlug, filters, DEFAULT_GA_EVENTS_VIEW)
  const rows = q.data?.rows ?? []
  const items = toItems('events', rows, (r) => r.dim)
  const cols: Col<(typeof rows)[number]>[] = [{ label: 'Count', value: (r) => r.event_count, change: (r) => r.event_count_change }]
  return (
    <CardShell title="Events" count={countLabel(q.data?.total, 'events')} onExpand={() => onExpand('events')} className={className}>
      <RankedList items={items} cols={cols} kind="plain" loading={q.isFetching} empty="No events for this period" barColor={ROW_FILL} />
    </CardShell>
  )
}

/** A card with nothing defined yet: what it would show, the button that creates it, and suggestions. */
function SetupEmpty({ art, title, body, action, suggestions }: {
  art: 'layers' | 'folder' | 'tag'; title: string; body: string; action: React.ReactNode
  suggestions?: { label: string; onClick: () => void }[]
}) {
  return (
    <EmptyState
      variant="section"
      art={art}
      title={title}
      action={
        <div className="flex max-w-sm flex-col items-center gap-3">
          <p className="text-xs text-muted-foreground">{body}</p>
          {action}
          {suggestions && suggestions.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
              <span className="text-xs text-muted-foreground">Start from:</span>
              {suggestions.map((sg) => (
                <Button key={sg.label} variant="dashed" size="xs" onClick={sg.onClick}><PlusIcon /> {sg.label}</Button>
              ))}
            </div>
          )}
        </div>
      }
    />
  )
}

const STOP = new Set(['the', 'and', 'for', 'with', 'what', 'how', 'does', 'from', 'your', 'that', 'this', 'are', 'can', 'who', 'why', 'when', 'best', 'free', 'near', 'into', 'vs', 'is', 'to', 'of', 'in', 'on', 'a', 'an', 'my', 'do', 'per'])

/** Words that recur across the top keywords, brand words left out: likely topics. */
function suggestTopics(keywords: string[], brand: string[]): string[] {
  const brandWords = brand.flatMap((b) => b.toLowerCase().split(/\s+/))
  const counts = new Map<string, number>()
  for (const k of keywords) {
    for (const w of new Set(k.toLowerCase().split(/[^a-z0-9]+/))) {
      if (w.length < 4 || STOP.has(w) || brandWords.some((b) => b && (w.includes(b) || b.includes(w)))) continue
      counts.set(w, (counts.get(w) ?? 0) + 1)
    }
  }
  return [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w)
}

/** First path segments shared by several pages: likely site sections. */
function suggestSections(paths: string[]): string[] {
  const counts = new Map<string, number>()
  for (const p of paths) {
    const seg = toPath(p).split('/').filter(Boolean)[0]
    if (seg && seg.length > 1 && !seg.includes('.')) counts.set(seg, (counts.get(seg) ?? 0) + 1)
  }
  return [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s]) => s)
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

function ClustersCard({ workspaceSlug, filters, onExpand, className }: CardProps) {
  const settings = useOrganicSettings(workspaceSlug)
  const defined = settings.data?.clusters.length ?? 0
  const q = useGscGroup(workspaceSlug, filters, 'cluster', defined > 0)
  const kw = useGscDimension(workspaceSlug, filters, { dimension: 'query', ...DEFAULT_DIMENSION_VIEW }, defined === 0)
  const [dialog, setDialog] = useState<{ name: string; keywords: string[] } | null>(null)
  const suggestions = useMemo(
    () => (defined === 0 ? suggestTopics((kw.data?.rows ?? []).map((r) => r.dim), [...(settings.data?.branded ?? []).map((b) => b.term), ...(settings.data?.brandedSuggestions ?? [])]) : []),
    [defined, kw.data, settings.data],
  )
  const [trend, setTrend] = useState<GscTrend>('highest')
  const items: Item<GroupRow>[] = byTrend(q.data?.rows ?? [], trend, (r) => absChange(r.clicks, r.clicks_change)).slice(0, TOP_N).map((r) => ({ key: r.id, label: r.name, text: r.name, raw: r }))
  const add = (
    <Button variant="ghost" size="icon-sm" title="New topic cluster" aria-label="New topic cluster" onClick={() => setDialog({ name: '', keywords: [] })}><PlusIcon /></Button>
  )
  return (
    <CardShell
      title="Topic clusters"
      info="Keywords grouped by topic, added up. Whether a subject is gaining ground is easier to read here than across single keywords."
      count={defined ? `${defined} clusters` : undefined}
      onExpand={defined ? () => onExpand('query', true) : undefined}
      actions={defined > 0 && <>{add}<TrendSwitch value={trend} onChange={setTrend} /></>}
      className={className}
    >
      {settings.isLoading ? <LoadingRows cols={2} /> : defined === 0 ? (
        <SetupEmpty
          art="layers"
          title="Track topics, not single keywords"
          body="Group keywords by the words they share, such as everything about fees, and see each topic's clicks and position as one line."
          action={<Button size="sm" onClick={() => setDialog({ name: '', keywords: [] })}><PlusIcon /> Create topic cluster</Button>}
          suggestions={suggestions.map((w) => ({ label: cap(w), onClick: () => setDialog({ name: cap(w), keywords: [w] }) }))}
        />
      ) : (
        <RankedList items={items} cols={gscCols as unknown as Col<GroupRow>[]} kind="plain" loading={q.isFetching} empty={trend === 'highest' ? 'No clicks in these clusters this period' : trendEmpty(trend, 'clusters', 'clicks')} barColor={ROW_FILL} />
      )}
      <ClusterDialog open={!!dialog} onOpenChange={(o) => { if (!o) setDialog(null) }} workspaceSlug={workspaceSlug} initial={dialog ?? undefined} />
    </CardShell>
  )
}

function GroupsCardView<R extends { id: string; name: string }>({ workspaceSlug, onExpand, className, rows, cols, loading, pagePaths, barColor, delta, measure }: CardProps & {
  /** Absolute change of the row's main measure, for Growing / Declining. */
  delta: (r: R) => number; measure: string
  rows: R[]; cols: Col<R>[]; loading: boolean; pagePaths: string[]; barColor?: string
}) {
  const settings = useOrganicSettings(workspaceSlug)
  const defined = settings.data?.groups.length ?? 0
  const [dialog, setDialog] = useState<{ name: string; rules: Rule[] } | null>(null)
  const suggestions = useMemo(() => (defined === 0 ? suggestSections(pagePaths) : []), [defined, pagePaths])
  const [trend, setTrend] = useState<GscTrend>('highest')
  const items: Item<R>[] = byTrend(rows, trend, delta).slice(0, TOP_N).map((r) => ({ key: r.id, label: r.name, text: r.name, raw: r }))
  return (
    <CardShell
      title="Content groups"
      info="Pages grouped by their path, added up, so you can compare the blog against product pages against docs."
      count={defined ? `${defined} groups` : undefined}
      onExpand={defined ? () => onExpand('page', true) : undefined}
      actions={defined > 0 && <>
        <Button variant="ghost" size="icon-sm" title="New content group" aria-label="New content group" onClick={() => setDialog({ name: '', rules: [] })}><PlusIcon /></Button>
        <TrendSwitch value={trend} onChange={setTrend} />
      </>}
      className={className}
    >
      {settings.isLoading ? <LoadingRows cols={cols.length} /> : defined === 0 ? (
        <SetupEmpty
          art="folder"
          title="Compare sections of your site"
          body="Group pages by their path, such as everything under /blog/, and see each section's traffic as one line."
          action={<Button size="sm" onClick={() => setDialog({ name: '', rules: [] })}><PlusIcon /> Create content group</Button>}
          suggestions={suggestions.map((sec) => ({ label: `/${sec}/`, onClick: () => setDialog({ name: cap(sec), rules: [{ op: 'contains', value: `/${sec}/` }] }) }))}
        />
      ) : (
        <RankedList items={items} cols={cols} kind="plain" loading={loading} empty={trend === 'highest' ? 'No traffic in these groups this period' : trendEmpty(trend, 'groups', measure)} barColor={barColor} />
      )}
      <GroupDialog open={!!dialog} onOpenChange={(o) => { if (!o) setDialog(null) }} workspaceSlug={workspaceSlug} initial={dialog ?? undefined} />
    </CardShell>
  )
}

function GscGroupsCard(p: CardProps) {
  const settings = useOrganicSettings(p.workspaceSlug)
  const q = useGscGroup(p.workspaceSlug, p.filters, 'group', (settings.data?.groups.length ?? 0) > 0)
  const pages = useGscDimension(p.workspaceSlug, p.filters, { dimension: 'page', ...DEFAULT_DIMENSION_VIEW })
  const paths = useMemo(() => (pages.data?.rows ?? []).map((r) => r.dim), [pages.data])
  return <GroupsCardView {...p} rows={q.data?.rows ?? []} cols={gscCols as unknown as Col<GroupRow>[]} loading={q.isFetching} pagePaths={paths} barColor={ROW_FILL} delta={(r) => absChange(r.clicks, r.clicks_change)} measure="clicks" />
}
function GaGroupsCard(p: CardProps) {
  const q = useGaGroup(p.workspaceSlug, p.filters)
  const pages = useGaDimension(p.workspaceSlug, p.filters, { dimension: 'page', ...DEFAULT_GA_DIMENSION_VIEW })
  const paths = useMemo(() => (pages.data?.rows ?? []).map((r) => r.dim), [pages.data])
  return <GroupsCardView {...p} rows={q.data?.rows ?? []} cols={gaCols as unknown as Col<GaGroupRow>[]} loading={q.isFetching} pagePaths={paths} barColor={ROW_FILL} delta={(r) => absChange(r.sessions, r.sessions_change)} measure="sessions" />
}
function CombinedGroupsCard({ hasGa, ...p }: CardProps & { hasGa: boolean }) {
  const q = useCombinedGroup(p.workspaceSlug, p.filters)
  const pages = useCombinedDimension(p.workspaceSlug, p.filters, { dimension: 'page', ...DEFAULT_DIMENSION_VIEW })
  const paths = useMemo(() => ((pages.data?.rows ?? []) as CombinedRow[]).map((r) => r.dim), [pages.data])
  const cols = (combinedCols as unknown as Col<CombinedGroupRow>[]).filter((c) => hasGa || !GA_LABELS.has(c.label))
  return <GroupsCardView {...p} rows={q.data?.rows ?? []} cols={cols} loading={q.isFetching} pagePaths={paths} barColor={ROW_FILL} delta={(r) => (r.clicks != null ? absChange(r.clicks, r.clicks_change) : absChange(r.sessions, r.sessions_change))} measure="clicks" />
}

const RANKING_SAMPLE = 100

/** First (new) or last (lost) day with impressions, for the keywords on screen. */
function useSeenDates(workspaceSlug: string, filters: OrganicFilters, mode: 'new' | 'lost', queries: string[]) {
  const sampleMode = useSampleMode()
  const params = { ...filtersToParams(filters), mode, queries: queries.join('|') }
  return useQuery<Record<string, string | null>>({
    queryKey: ['gsc-seen', workspaceSlug, params, sampleMode],
    enabled: !!workspaceSlug && !sampleMode && queries.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => (await getJson<{ seen: Record<string, string | null> }>(`/api/organic/gsc/seen?${qs(workspaceSlug, params)}`)).seen,
  })
}
/** "Nov 12" from YYYY-MM-DD, read as a calendar day (no timezone shift). */
const shortDay = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

function RankingsCard({ workspaceSlug, filters, onPick, className }: CardProps) {
  const [mode, setMode] = useState<'new' | 'lost'>('new')
  /* The keywords whose impressions moved most, in the direction asked; of those, the ones with no
     impressions in the other period are new or lost. Lost rows exist only with include_lost. */
  const q = useGscDimension(workspaceSlug, filters, {
    dimension: 'query', sortMetric: 'impressions', sortDir: 'desc', page: 0, pageSize: RANKING_SAMPLE,
    trend: mode === 'new' ? 'growing' : 'declining', includeLost: mode === 'lost',
  })
  const sampleMode = useSampleMode()
  const sampleRows = useSample<DimensionRow[]>('organic.rankings', mode)
  const rows = sampleMode
    ? (sampleRows ?? [])
    : (q.data?.rows ?? []).filter((r) => (mode === 'new' ? !r.impressions_prev && (r.impressions ?? 0) > 0 : !r.impressions && (r.impressions_prev ?? 0) > 0))
  // The dimension pipe returns the dates; the /seen fallback runs only for rows that came without.
  const shown = rows.slice(0, TOP_N).filter((r) => !(mode === 'new' ? r.first_seen : r.last_seen)).map((r) => r.dim)
  const seen = useSeenDates(workspaceSlug, filters, mode, shown)
  const items = toItems('query', rows, (r) => r.dim)
  // The dimension pipe returns the dates once deployed; until then they come from /seen.
  const seenDay = (r: DimensionRow) => {
    const day = (mode === 'new' ? r.first_seen : r.last_seen) ?? seen.data?.[r.dim]
    return day ? shortDay(day) : null
  }
  const cols: Col<DimensionRow>[] = mode === 'new'
    ? [{ label: 'First seen', value: () => null, text: seenDay }, { label: 'Clicks', value: (r) => r.clicks }, { label: 'Impr.', value: (r) => r.impressions }, { label: 'Position', value: (r) => r.position, format: fmtPos }]
    : [{ label: 'Last seen', value: () => null, text: seenDay }, { label: 'Clicks', value: (r) => r.clicks_prev }, { label: 'Impr.', value: (r) => r.impressions_prev }, { label: 'Position', value: (r) => r.position_prev, format: fmtPos }]
  return (
    <CardShell
      title={mode === 'new' ? 'New rankings' : 'Lost rankings'}
     
      info={`Keywords that showed up in search this period and not the one before (new), or the other way round (lost: its numbers are from the period before). Taken from the ${RANKING_SAMPLE} keywords whose impressions changed most.`}
      count={rows.length ? `${rows.length} keywords` : undefined}
      actions={<SegmentedControl size="sm" value={mode} onChange={setMode} options={[{ value: 'new', label: 'New' }, { value: 'lost', label: 'Lost' }]} />}
      className={className}
    >
      <RankedList
        items={items}
        cols={cols}
        kind="keyword"
        loading={q.isFetching}
        empty={mode === 'new' ? 'No new keywords this period' : 'No keywords dropped out this period'}
        onPick={mode === 'new' ? (it) => onPick('query', it.raw.dim) : undefined}
        barOf={(r) => (mode === 'new' ? r.impressions : r.impressions_prev)}
        barColor={mode === 'new' ? 'var(--color-positive, #16a34a)' : 'var(--color-negative, #dc2626)'}
      />
    </CardShell>
  )
}

type BrandKpis = { clicks?: { value: number; change: number | null }; impressions?: { value: number; change: number | null } }
interface BrandSplit { all: BrandKpis; branded: BrandKpis; nonBranded: BrandKpis }

/*
 * The split, fetched fresh and keyed by the brand terms: the request URLs do not change when a term
 * is added (the server resolves the terms), so a cached response would keep showing the old split.
 */
function useBrandSplit(workspaceSlug: string, filters: OrganicFilters, termsKey: string, enabled: boolean) {
  const sampleMode = useSampleMode()
  const base = filtersToParams({ ...filters, brandedMode: 'all' })
  const overviewPending = useOverviewPending()
  return useQuery<BrandSplit>({
    queryKey: brandSplitKey(workspaceSlug, filters, termsKey, sampleMode),
    enabled: enabled && !overviewPending && !!workspaceSlug,
    placeholderData: keepPreviousIf(() => true),
    queryFn: async () => {
      if (sampleMode) return sample<BrandSplit>('organic.brandSplit')
      const get = <T,>(path: string, extra: Record<string, string>) => getJson<T>(`/api/organic/gsc/${path}?${qs(workspaceSlug, { ...base, ...extra })}`, { fresh: true })
      type K = { kpis: BrandKpis }
      const [all, b, n] = await Promise.all([
        get<K>('kpis', {}), get<K>('kpis', { branded: 'branded' }), get<K>('kpis', { branded: 'non_branded' }),
      ])
      return { all: all.kpis, branded: b.kpis, nonBranded: n.kpis }
    },
  })
}

function BrandedCard({ workspaceSlug, filters, onPick, className }: CardProps) {
  const settings = useOrganicSettings(workspaceSlug)
  const terms = settings.data?.branded ?? []
  const [open, setOpen] = useState(false)
  const termsKey = brandTermsKey(terms)
  const q = useBrandSplit(workspaceSlug, filters, termsKey, terms.length > 0)
  const d = q.data
  const total = d?.all.clicks?.value ?? 0
  const nb = d?.nonBranded.clicks?.value ?? 0
  const br = d?.branded.clicks?.value ?? 0
  // Google withholds rare searches, so their clicks count in the total but belong to neither side.
  const hidden = Math.max(total - nb - br, 0)
  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0)
  const rows = [
    { key: 'non_branded', label: 'Non-branded', clicks: nb, change: d?.nonBranded.clicks?.change, impr: d?.nonBranded.impressions?.value, color: seriesColor(0), pick: true },
    { key: 'branded', label: 'Branded', clicks: br, change: d?.branded.clicks?.change, impr: d?.branded.impressions?.value, color: seriesColor(1), pick: true },
    { key: 'hidden', label: 'Hidden by Google', clicks: hidden, change: null, impr: undefined, color: OTHER_COLOR, pick: false },
  ]
  return (
    <CardShell
      title="Branded vs non-branded"
      info="Branded searches contain one of your brand terms: people who already know you. Non-branded is what your SEO work wins."
      actions={terms.length > 0 && <Button variant="secondary" size="sm" onClick={() => setOpen(true)}><TagIcon /> Manage brand terms</Button>}
      className={className}
    >
      {settings.isLoading ? <LoadingRows cols={1} /> : terms.length === 0 ? (
        <SetupEmpty
          art="tag"
          title="Split out searches for your brand"
          body="Searches for your name come from people who already know you. Add your brand terms to see how much traffic your SEO wins on its own."
          action={<Button size="sm" onClick={() => setOpen(true)}><PlusIcon /> Add brand terms</Button>}
          suggestions={(settings.data?.brandedSuggestions ?? []).slice(0, 4).map((t) => ({ label: t, onClick: () => setOpen(true) }))}
        />
      ) : !d ? <LoadingRows cols={1} /> : (
        <div className={cn('flex flex-1 flex-col gap-4', q.isFetching && 'opacity-60 transition-opacity')}>
          {/* The same shape as Devices: a large ring with the total, its parts listed beside it. */}
          <div className="flex flex-1 flex-wrap items-center justify-center gap-8 py-2">
            <Donut
              className="size-60 shrink-0"
              size="lg"
              label="Clicks by branded and non-branded search"
              slices={rows.filter((r) => r.clicks > 0).map((r) => ({ name: r.label, value: r.clicks, color: r.color }))}
              centre={{ value: fmt(total), label: 'Clicks' }}
            />
            <div className="flex min-w-56 flex-1 flex-col gap-4">
              {rows.map((r) => {
                /* The hidden row carries an (i) button, so it cannot be a button itself. */
                const Row = r.pick ? 'button' : 'div'
                return (
                  <Row key={r.key} {...(r.pick ? { type: 'button' as const, onClick: () => onPick('branded', r.key), title: 'Filter the page to this' } : {})}
                    className={cn('-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 text-left', r.pick && 'hover:bg-hover')}>
                    <span className="size-3 shrink-0 rounded-full" style={{ background: r.color }} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-1 text-sm text-foreground">
                        {r.label}
                        {r.key === 'hidden' && <InfoTip>Google leaves rare searches out of the keyword data to protect privacy. Their clicks count in the total, but nobody can tell whether they were branded.</InfoTip>}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                        {fmt(r.clicks)} clicks{r.impr != null && ` · ${fmt(r.impr)} impr.`} <TrendBadge change={r.change} />
                      </span>
                    </span>
                    <span className="text-2xl tabular-nums text-foreground">{pct(r.clicks)}%</span>
                  </Row>
                )
              })}
            </div>
          </div>
        </div>
      )}
      <BrandTermsDialog open={open} onOpenChange={setOpen} workspaceSlug={workspaceSlug} />
    </CardShell>
  )
}

const WIDE = 'lg:col-span-2'

/** `sources`: which products are connected. Combined mode leaves out what a missing one would show empty. */
export function OverviewCards({ platform, sources, ...p }: Omit<CardProps, 'className'> & { platform: Platform; sources: { gsc: boolean; ga4: boolean } }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {platform === 'gsc' && (
        <>
          <GscCard card="query" {...p} />
          <GscCard card="page" {...p} />
          <BrandedCard {...p} />
          <RankingsCard {...p} />
          <ClustersCard {...p} />
          <GscGroupsCard {...p} />
          <GscCard card="country" {...p} />
          <GscCard card="device" {...p} />
        </>
      )}
      {platform === 'bing' && (
        <>
          <BingCard card="query" {...p} />
          <BingCard card="page" {...p} />
        </>
      )}
      {platform === 'ga4' && (
        <>
          <GaCard card="source" {...p} />
          <GaCard card="channel" {...p} />
          <GaCard card="page" {...p} />
          <GaGroupsCard {...p} />
          <GaCard card="device" {...p} />
          <GaCard card="country" {...p} />
          <EventsCard {...p} className={WIDE} />
        </>
      )}
      {platform === 'both' && (
        <>
          {/* The one card where both products describe the same rows, so it gets the width for both. */}
          <CombinedCard card="page" {...p} hasGa={sources.ga4} className={WIDE} />
          {/* Combined shows what joins both sources. Keyword-only cards (Keywords, New / Lost rankings,
              Topic clusters) and Events live on their own platform's tab. Cards go in related pairs. */}
          {sources.ga4 && <GaCard card="source" {...p} />}
          {sources.ga4 && <GaCard card="channel" {...p} />}
          {sources.gsc && <BrandedCard {...p} />}
          <CombinedGroupsCard {...p} hasGa={sources.ga4} />
          <CombinedCard card="country" {...p} hasGa={sources.ga4} />
          <CombinedCard card="device" {...p} hasGa={sources.ga4} />
        </>
      )}
    </div>
  )
}
