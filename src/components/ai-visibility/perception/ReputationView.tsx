'use client'

import React, { useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { AdjustmentsHorizontalIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Stat, StatGroup } from '@/components/ui/stat'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { Delta } from '@/components/ui/delta'
import { EmptyState } from '@/components/ui/empty-state'
import { Combobox } from '@/components/ui/combobox'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ChartLegend } from '@/components/ui/charts/theme'
import { MetricChart } from '@/components/ui/charts/metric-chart'
import { RadarChart } from '@/components/ui/charts/radar'
import type { Grain } from '@/components/ui/charts/format'
import { SENTIMENT_COLORS, sequentialColor, seriesColor } from '@/lib/theme/palette'
import { bucketSentiment, type SentimentOverview } from '@/hooks/useAIVisibilityData'
import { getBrandFavicon } from '@/lib/favicon'
import { cn } from '@/lib/utils'
import type { GroupStat, MarketCell, OverviewData, TrackedBrand } from './use-perception'
import { BarRow, BrandMark, PlatformMarks, ToneBar, TrackedBadge, ago, pct, toneChip } from './parts'
import type { EvidenceTarget } from './EvidenceDrawer'

/*
 * Reputation: how AI sees the brand, on one page.
 *   - the sentiment score, from the daily tracked prompts (every answer that mentions the brand)
 *   - the qualities AI ascribes to it and how it judges them, from the weekly perception prompts
 *   - who AI names first for the qualities buyers decide on (the grid and the brand-shape radar),
 *     from the "best for" prompts, where no brand is named in the question
 */

type Row = GroupStat & { share: number; trend: number | null; rank: number | null; rivals: number }
const RADAR_MAX_BRANDS = 3

/** The heatmap's cell fill: the palette's blue ramp in ten steps, darkest for the highest score. */
function cellFill(score: number): string {
  const step = Math.min(9, Math.floor(Math.max(0, Math.min(100, score)) / 10))
  return sequentialColor(9 - step, 10)
}

function marketTable(data: OverviewData) {
  const byCell = new Map<string, MarketCell>()
  for (const m of data.market) byCell.set(`${m.groupId}|${m.brandId}`, m)
  const score = (g: string, b: string) => byCell.get(`${g}|${b}`)?.score ?? 0
  const rankOf = (g: string, b: string) => {
    if (!byCell.get(`${g}|${b}`)?.answers) return null
    const mine = score(g, b)
    // Never named for this quality: there is no rank. Counting the brands above a score of 0 used
    // to print "#6 of 14" for a brand AI did not mention once.
    if (mine <= 0) return null
    return 1 + data.brands.filter((x) => x.id !== b && score(g, x.id) > mine).length
  }
  const leaderOf = (g: string, except?: string) =>
    data.brands.filter((b) => b.id !== except).sort((a, b) => score(g, b.id) - score(g, a.id))[0] ?? null
  const answered = (data.targets ?? []).filter((t) => data.market.some((m) => m.groupId === t.id && m.answers > 0))
  return { answered, score, rankOf, leaderOf }
}

export function ReputationView({
  data, sentiment, onOpen, onManage,
}: {
  data: OverviewData
  /** The tracked-prompt sentiment, started by the tab alongside the overview. Always daily points. */
  sentiment: { data?: SentimentOverview | null; isLoading: boolean }
  onOpen: (t: EvidenceTarget) => void
  onManage: () => void
}) {
  const brand = data.brand!
  const total = data.attributes[0]?.totalAnswers ?? 0
  const { answered, score, rankOf, leaderOf } = useMemo(() => marketTable(data), [data])
  const brandColor = useMemo(() => new Map(data.brands.map((b, i) => [b.id, seriesColor(i)])), [data.brands])

  // Sentiment (tracked prompts)
  const [grain, setGrain] = useState<Grain>('daily')
  const s = sentiment.data?.summary
  const sn = s ? s.positive + s.neutral + s.negative : 0
  // The grain buckets the daily points here, so switching it asks the server for nothing.
  const series = useMemo(() => bucketSentiment(sentiment.data?.timeseries ?? [], grain).map((d) => {
    const n = d.positive + d.neutral + d.negative
    // Rounded parts of a whole: neutral takes the remainder so a day's bar is exactly 100.
    const positive = n ? Math.round((d.positive / n) * 100) : null
    const negative = n ? Math.round((d.negative / n) * 100) : null
    return {
      date: d.date, score: d.score, positive, negative,
      neutral: n ? Math.max(0, 100 - (positive ?? 0) - (negative ?? 0)) : null,
    }
  }), [sentiment.data, grain])

  // Attributes
  const rows = useMemo<Row[]>(() => data.attributes.map((g) => {
    const prevAnswers = g.answers - g.recentAnswers
    const prevTotal = g.totalAnswers - g.recentTotal
    const trend = g.recentTotal > 0 && prevTotal > 0 ? pct(g.recentAnswers, g.recentTotal) - pct(prevAnswers, prevTotal) : null
    return { ...g, share: pct(g.answers, total), trend, rank: g.origin === 'target' ? rankOf(g.groupId, brand.id) : null, rivals: data.brands.length }
  }), [data, total, rankOf, brand.id])

  const openAttribute = (r: { groupId: string; label: string; origin: 'found' | 'target' } & Partial<Row>) => {
    const leader = r.origin === 'target' ? leaderOf(r.groupId, brand.id) : null
    onOpen({
      kind: 'attribute', groupId: r.groupId, label: r.label, origin: r.origin,
      context: {
        share: r.share ?? null,
        negativeShare: r.positive != null ? pct(r.negative ?? 0, (r.positive ?? 0) + (r.neutral ?? 0) + (r.negative ?? 0)) : null,
        positiveShare: r.positive != null ? pct(r.positive ?? 0, (r.positive ?? 0) + (r.neutral ?? 0) + (r.negative ?? 0)) : null,
        rank: r.origin === 'target' ? rankOf(r.groupId, brand.id) : null,
        ownScore: r.origin === 'target' ? score(r.groupId, brand.id) : null,
        leader: leader && score(r.groupId, leader.id) > score(r.groupId, brand.id) ? { name: leader.name, score: score(r.groupId, leader.id) } : null,
        platforms: r.platforms ?? [],
      },
    })
  }

  // Headline strip
  const top = rows[0]
  const lead = answered.map((t) => ({ t, s: score(t.id, brand.id) })).filter((x) => rankOf(x.t.id, brand.id) === 1 && x.s > 0).sort((a, b) => b.s - a.s)[0]
  const gap = answered
    .map((t) => { const best = leaderOf(t.id, brand.id); return { t, mine: score(t.id, brand.id), best, theirs: best ? score(t.id, best.id) : 0 } })
    .filter((x) => x.theirs > x.mine)
    .sort((a, b) => (b.theirs - b.mine) - (a.theirs - a.mine))[0]

  const answeredIds = useMemo(() => new Set(answered.map((t) => t.id)), [answered])

  // Brand shape
  const defaultRadar = useMemo(() => {
    const totalOf = (b: string) => answered.reduce((acc, t) => acc + score(t.id, b), 0)
    const rivals = data.brands.filter((b) => b.id !== brand.id).sort((a, b) => totalOf(b.id) - totalOf(a.id)).slice(0, RADAR_MAX_BRANDS - 1)
    return [brand.id, ...rivals.map((r) => r.id)]
  }, [answered, data.brands, brand.id, score])
  const [radarPick, setRadarPick] = useState<string[] | null>(null)
  const radarBrands = (radarPick ?? defaultRadar).map((id) => data.brands.find((b) => b.id === id)).filter(Boolean) as TrackedBrand[]

  if (!rows.length && !answered.length && !s?.answers) {
    return <EmptyState variant="section" icon={SparklesIcon} title="Nothing yet" description={`Once this week's perception prompts have run, how AI describes ${brand.name} shows up here.`} />
  }

  const max = Math.max(1, ...rows.map((r) => r.answers))
  const heatBrands = orderHeatBrands(data.brands, answered.map((t) => t.id), score, brand.id)

  const columns: ColumnDef<Row, unknown>[] = [
    {
      id: 'label', accessorKey: 'label', header: 'Quality', size: 280, meta: { label: 'Quality' },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate">{row.original.label}</span>
          {row.original.origin === 'target' && <TrackedBadge />}
        </div>
      ),
    },
    {
      id: 'share', accessorKey: 'share', header: 'Share', size: 90,
      meta: { align: 'right', label: 'Share', info: { body: `How often AI brings this up when asked about ${brand.name}.`, formula: 'Answers mentioning it / Answers about the brand' } },
      cell: ({ row }) => <span className="tabular-nums">{row.original.share}%</span>,
    },
    {
      id: 'tone', header: 'Tone', size: 170, enableSorting: false, meta: { label: 'Tone', info: 'How AI judges the brand on this quality.' },
      cell: ({ row }) => {
        const c = toneChip(row.original.positive, row.original.neutral, row.original.negative)
        return <div className="flex items-center gap-2"><ToneBar {...row.original} /><span className="text-xs text-muted-foreground">{c.label}</span></div>
      },
    },
    {
      id: 'prominence', accessorKey: 'prominence', header: 'Prominence', size: 120,
      meta: { align: 'right', label: 'Prominence', info: { body: 'How early AI brings it up. 100 means it is the first thing AI says about the brand, every time.', formula: 'Average over answers of 100 for first, minus 10 per later position, 0 when absent' } },
      cell: ({ row }) => <span className="tabular-nums">{Math.round(row.original.prominence)}</span>,
    },
    {
      id: 'rank', accessorKey: 'rank', header: 'Named first', size: 120, sortUndefined: 'last',
      meta: { align: 'right', label: 'Named first', info: 'For tracked qualities: where the brand ranks when AI is asked which product is best for it.' },
      cell: ({ row }) => row.original.rank
        ? <span className="tabular-nums">#{row.original.rank} of {row.original.rivals}</span>
        : row.original.origin === 'target' && answeredIds.has(row.original.groupId)
          ? <span className="text-muted-foreground">Not named</span>
          : <span className="text-muted-foreground">-</span>,
    },
    {
      id: 'trend', accessorKey: 'trend', header: 'Last week', size: 110, sortUndefined: 'last',
      meta: { align: 'right', label: 'Last week', info: 'Change in share over the last week against the weeks before it.' },
      cell: ({ row }) => <Delta value={row.original.trend} suffix=" pts" decimals={0} />,
    },
    { id: 'platforms', header: 'Platforms', size: 120, enableSorting: false, meta: { label: 'Platforms' }, cell: ({ row }) => <PlatformMarks platforms={row.original.platforms} /> },
    { id: 'lastSeen', accessorKey: 'lastSeen', header: 'Last seen', size: 120, meta: { align: 'right', label: 'Last seen' }, cell: ({ row }) => <span className="text-muted-foreground">{ago(row.original.lastSeen)}</span> },
  ]

  return (
    <div className="flex flex-col gap-section">
      <Card>
        <StatGroup columns={4}>
          <Stat
            label="Sentiment score"
            info={<InfoTip title="Sentiment score" formula="50 + (% positive - % negative) / 2">Every answer to your tracked prompts that mentions {brand.name} is read as positive, neutral or negative. 100 means all positive, 50 balanced, 0 all negative.</InfoTip>}
            value={s?.score == null ? '-' : Math.round(s.score)}
            description={s && sn ? `${pct(s.positive, sn)}% positive · ${pct(s.negative, sn)}% negative` : 'No mentions in this period'}
            loading={sentiment.isLoading && !sentiment.data}
          />
          <Stat
            label="Most said about you"
            info={`The quality AI raises most often when asked about ${brand.name}.`}
            value={top ? <span className="text-lg">{top.label}</span> : <span className="text-lg text-muted-foreground">Nothing yet</span>}
            description={top ? `in ${top.share}% of answers, ${toneChip(top.positive, top.neutral, top.negative).label.toLowerCase()}` : 'Waiting for the weekly run'}
          />
          <Stat
            label="Where you lead"
            info="The tracked quality where AI names you before every competitor."
            value={lead ? <span className="text-lg">{lead.t.label}</span> : <span className="text-lg text-muted-foreground">{answered.length ? 'Nowhere yet' : 'Nothing yet'}</span>}
            description={lead ? `AI names you first · score ${Math.round(lead.s)}` : answered.length ? 'No quality where AI names you first' : 'Waiting for the weekly run'}
          />
          <Stat
            label="Biggest gap"
            info="The tracked quality where a competitor is furthest ahead of you."
            value={gap ? <span className="text-lg">{gap.t.label}</span> : <span className="text-lg text-muted-foreground">{answered.length ? 'None' : 'Nothing yet'}</span>}
            description={gap ? `${gap.best?.name} ${Math.round(gap.theirs)} vs you ${Math.round(gap.mine)}` : answered.length ? 'You lead or tie on every tracked quality' : 'Waiting for the weekly run'}
          />
        </StatGroup>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <MetricChart
          className="xl:col-span-3"
          // The split is parts of a whole, so it stacks as bars; the score is its own reading, an area.
          metrics={[
            { key: 'positive', label: 'Positive', value: s && sn ? `${pct(s.positive, sn)}%` : '-', axis: 'score', format: 'percent', color: SENTIMENT_COLORS.positive, mark: 'bar', stack: 'split', info: 'Mentions where the answer recommends or praises the brand.' },
            { key: 'neutral', label: 'Neutral', value: s && sn ? `${pct(s.neutral, sn)}%` : '-', axis: 'score', format: 'percent', color: SENTIMENT_COLORS.neutral, mark: 'bar', stack: 'split', info: 'Mentions that name the brand without judging it.' },
            { key: 'negative', label: 'Negative', value: s && sn ? `${pct(s.negative, sn)}%` : '-', axis: 'score', format: 'percent', color: SENTIMENT_COLORS.negative, mark: 'bar', stack: 'split', info: 'Mentions where the answer criticises the brand, warns against it or lists drawbacks.' },
            { key: 'score', label: 'Sentiment score', value: s?.score == null ? '-' : Math.round(s.score), axis: 'score', mark: 'area', info: 'Positive 100, neutral 50, negative 0, averaged over every tracked answer that mentions the brand.' },
          ]}
          data={series}
          xFormat={(d) => { try { return format(parseISO(d), 'MMM d') } catch { return d } }}
          axes={[{ id: 'score', domain: [0, 100] }]}
          defaultSelected={['positive', 'neutral', 'negative']}
          chartTypes={false}
          defaultType="bar"
          grain={{ value: grain, onChange: setGrain }}
          loading={sentiment.isLoading && !sentiment.data}
          empty="No sentiment for this period"
        />

        <Card className="flex flex-col xl:col-span-2">
          <CardHeader
            actions={answered.length >= 3 ? (
              <Combobox
                multiple
                options={data.brands.map((b) => ({ value: b.id, label: b.name, icon: getBrandFavicon(b.name, b.domain) }))}
                value={radarBrands.map((b) => b.id)}
                onValueChange={(v: string[]) => setRadarPick(v.slice(-RADAR_MAX_BRANDS))}
                size="sm"
                placeholder="Compare"
                renderValue={() => `Compare ${radarBrands.length}/${data.brands.length}`}
              />
            ) : undefined}
          >
            <CardTitle info={<InfoTip title="Competitive profile" formula="Per quality: average of 100 for named first, minus 10 per later position, 0 when not named">How early AI names each brand when asked which product is best for each quality. A bigger shape means AI reaches for that brand first more often.</InfoTip>}>
              Competitive profile
            </CardTitle>
            <CardDescription>Who AI reaches for first, one axis per quality</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {answered.length >= 3 ? (
              <>
                <RadarChart
                  className="h-72"
                  label="Competitive profile"
                  axes={answered.map((t) => t.label)}
                  series={radarBrands.map((b) => ({ key: b.id, label: b.name, color: brandColor.get(b.id)!, values: answered.map((t) => score(t.id, b.id)) }))}
                />
                <ChartLegend className="mt-2 justify-center" items={radarBrands.map((b) => ({ key: b.id, label: b.isOwn ? `${b.name} (you)` : b.name, color: brandColor.get(b.id)! }))} />
              </>
            ) : (
              <EmptyState variant="section" height="fit" title="Needs three tracked qualities" description="The shape draws once AI has answered at least three best-for questions. Add qualities in Manage." />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle info={`AI is asked about ${brand.name} by name. Each bar is the share of those answers that bring the quality up, with the tone it is said in.`}>How AI describes {brand.name}</CardTitle>
            <CardDescription>When asked about {brand.name} by name: % of answers that mention each quality</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {rows.slice(0, 10).map((r) => (
              <BarRow
                key={r.groupId}
                label={r.label}
                value={r.answers}
                max={max}
                display={`${r.share}%`}
                trailing={<ToneBar {...r} className="w-10 shrink-0" />}
                onClick={() => openAttribute(r)}
              />
            ))}
            {!rows.length && <p className="text-sm text-muted-foreground">AI has not described {brand.name} in this period.</p>}
          </CardContent>
        </Card>

        <Card className="xl:col-span-3">
          <CardHeader actions={<Button variant="secondary" size="sm" onClick={onManage}><AdjustmentsHorizontalIcon />Manage</Button>}>
            <CardTitle info={<InfoTip title="Who AI names first" formula="Average over answers of 100 for named first, minus 10 per later position, 0 when not named">Asked &quot;which is best for this?&quot; with no brand in the question, how early AI names each brand.</InfoTip>}>
              Who AI names first
            </CardTitle>
            <CardDescription>When buyers ask who is best for a quality, with no brand named: score 0 to 100 (100 = named first, 0 = not named)</CardDescription>
          </CardHeader>
          <CardContent>
            {answered.length ? (
              <div className="overflow-x-auto">
                <table className="w-full border-separate border-spacing-1 text-xs">
                  <thead>
                    <tr>
                      <th className="w-40" />
                      {heatBrands.map((b) => (
                        <th key={b.id} className="px-1 pb-1 font-ui font-normal text-foreground-secondary">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="flex flex-col items-center gap-1">
                                <BrandMark brand={b} />
                                <span className={cn('max-w-20 truncate', b.isOwn && 'font-medium text-foreground')}>{b.name}</span>
                                {/* Your column is named once, here, rather than outlined in every cell. */}
                                {b.isOwn && <span className="-mt-0.5 text-2xs font-medium text-brand">You</span>}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{b.name}{b.isOwn ? ' (you)' : ''}</TooltipContent>
                          </Tooltip>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {answered.map((t) => (
                      <tr key={t.id} className="cursor-pointer" onClick={() => openAttribute({ groupId: t.id, label: t.label, origin: 'target' })}>
                        <td className="max-w-40 truncate pr-2 text-sm text-foreground" title={t.label}>{t.label}</td>
                        {heatBrands.map((b) => {
                          const v = score(t.id, b.id)
                          return (
                            <td
                              key={b.id}
                              className={cn('h-8 min-w-14 rounded-md text-center tabular-nums', v >= 55 ? 'text-primary-foreground' : 'text-foreground', v === 0 && 'bg-subtle text-muted-foreground', )}
                              style={v > 0 ? { background: cellFill(v) } : undefined}
                            >
                              {Math.round(v)}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState variant="section" height="fit" title="No rankings yet" description="Best-for prompts run with the weekly set. Add a quality you want to be known for in Manage." />
            )}
          </CardContent>
        </Card>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(r) => r.groupId}
        onRowClick={openAttribute}
        initialSort={{ colId: 'share', dir: 'desc' }}
        pagination="client"
        pageSize={15}
        pinFirstColumn
        toolbar={(
          <div className="flex flex-col">
            {/* The same title and description as the cards above, so every section on the page reads alike. */}
            <h3 className="heading-section">All qualities</h3>
            <p className="text-sm text-foreground-secondary">Everything AI says about {brand.name}, how often, in what tone, and where you rank</p>
          </div>
        )}
        toolbarRight={<Button variant="secondary" size="sm" onClick={onManage}><AdjustmentsHorizontalIcon />Manage qualities</Button>}
        empty={{ title: 'Nothing in this period', description: 'Widen the date range or wait for this week\'s run.' }}
      />
    </div>
  )
}

/** Own brand first, then competitors by how often they are named at all, at most 7 columns. */
function orderHeatBrands(brands: TrackedBrand[], groupIds: string[], score: (g: string, b: string) => number, ownId: string): TrackedBrand[] {
  const total = (b: string) => groupIds.reduce((s, g) => s + score(g, b), 0)
  const own = brands.find((b) => b.id === ownId)
  const rest = brands.filter((b) => b.id !== ownId).sort((a, b) => total(b.id) - total(a.id)).slice(0, own ? 6 : 7)
  return own ? [own, ...rest] : rest
}
