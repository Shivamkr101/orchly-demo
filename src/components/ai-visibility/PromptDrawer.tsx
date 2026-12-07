'use client'
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'

import React, { useState, useMemo, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useQuery, useQueryClient, queryOptions, type QueryClient } from '@tanstack/react-query'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { MetricChart, type MetricDef } from '@/components/ui/charts/metric-chart'
import { formatDate, niceMax, type Grain } from '@/components/ui/charts/format'
import { ConditionChips, ConditionFilter, type ActiveFilter, type FilterField } from '@/components/ui/filter'
import Image from 'next/image'
import { differenceInCalendarDays, format, parseISO, startOfWeek, startOfMonth, subDays } from 'date-fns'
import { Delta } from '@/components/ui/delta'
import { usePromptExecutions, promptExecutionsQuery, citationsTabQuery, responseDetailQuery, appendPromptScope, windowFor, type DayWindow } from '@/hooks/useAIVisibilityData'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { getBrandFavicon, getFaviconUrl } from '@/lib/favicon'
import { StatusMark } from './drawer-parts'
import type { AnswerBrand, AnswerSummary } from './ResponseDetailDrawer'
import type { PromptRow } from './prompts/PromptsDataTable'
import { useHoverIntent } from './hover-intent'
import { NestedCitationsTable } from './citations/NestedCitationsTable'
import { Pager } from '@/components/ui/pager'
import { getJson } from '@/lib/http'
import { ANSWER_ENGINES, platformLogo, platformName } from '@/lib/platforms'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

// Carries the markdown renderer; loads the first time an answer is opened.
const ResponseDetailDrawer = dynamic(() => import('./ResponseDetailDrawer').then((m) => m.ResponseDetailDrawer), { ssr: false })

interface PromptDrawerProps {
  prompt: PromptRow | null
  open: boolean
  onClose: () => void
  selectedDateRange: string
  selectedPlatform: string
  onDateRangeChange?: (value: string) => void
  onPlatformChange?: (value: string) => void
  customDateRange?: { from?: Date; to?: Date }
}

type BottomTab = 'responses' | 'citations' | 'competitors'

const RESP_PAGE = 25 // the responses feed is server-paginated at this size

interface DetailsBrand { brand_name: string; brand_domain?: string | null }
interface BrandDayPoint {
  date: string
  visibility_score?: number | null
  rank?: number | null
  sentiment?: number | null
  sentiment_sum?: number | null
  sentiment_count?: number | null
  total_executions?: number | null
}
interface CitationDayPoint { date: string; cited?: number | null; total?: number | null }
interface SovDayPoint { date: string; brand_mentions?: number | null; total_mentions?: number | null }

/** /api/ai-visibility/prompts/[id]/details (and its sample answer, which adds `prompt`). */
interface PromptDetails {
  prompt?: { topic_name?: string | null }
  configuredBrands?: { primary: DetailsBrand | null; competitors?: DetailsBrand[] }
  brandTimeSeries?: { brand_name: string; data: BrandDayPoint[] }[]
  citationShareSeries?: { brand_name: string; data: CitationDayPoint[] }[]
  sovSeries?: SovDayPoint[]
}

/** One answer row of the prompt-executions feed. */
export interface ExecutionRow extends AnswerSummary {
  detected_brands?: AnswerBrand[] | null
  brand_cited?: boolean | null
}

/** One prompt's trend (visibility, position, citation share per brand) for the window. */
function promptDetailsQuery(promptId: string | null | undefined, win: DayWindow, platform: string, sampleMode: boolean) {
  return queryOptions({
    queryKey: ['ai-prompt-details', promptId ?? null, win.start_date, win.end_date, platform || 'all', sampleMode],
    queryFn: async ({ signal }): Promise<PromptDetails> => {
      if (sampleMode) return sample('ai-visibility.promptDetails', promptId!, win.start_date, win.end_date)
      const params = new URLSearchParams({ start_date: win.start_date, end_date: win.end_date })
      if (platform && platform !== 'all') params.append('model', platform)
      return getJson<PromptDetails>(`/api/ai-visibility/prompts/${promptId}/details?${params}`, { signal })
    },
    enabled: !!promptId,
    staleTime: 10 * 60 * 1000,
    // A platform or date change of the same prompt keeps its chart up; another prompt starts empty.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === promptId ? prev : undefined),
  })
}

/** What a prompt row's hover warms: the drawer's trend and its first page of answers. */
export function prefetchPromptDrawer(qc: QueryClient, prompt: { id: string; topic_id?: string | null }, f: {
  workspaceId: string | undefined; dateRange: string; customDateRange?: { from?: Date; to?: Date }; platform: string; sampleMode: boolean
}) {
  const win = windowFor(f.dateRange, f.customDateRange)
  void qc.prefetchQuery(promptDetailsQuery(prompt.id, win, f.platform || 'all', f.sampleMode))
  void qc.prefetchQuery(promptExecutionsQuery({
    workspaceId: f.workspaceId, topicId: prompt.topic_id ?? null, promptId: prompt.id, dateRange: f.dateRange, customDateRange: f.customDateRange,
    platform: f.platform || 'all', light: true, page: 1, sampleMode: f.sampleMode,
  }))
}

/** A brand's numbers for this prompt over the window: per bucket and overall, weighted by runs. */
interface BrandStats {
  name: string
  domain: string
  isPrimary: boolean
  visibility: number | null
  position: number | null
  citationShare: number | null
  sentiment: number | null
  /** Share of all brand mentions; the details route sends it for your brand only. */
  sov: number | null
  buckets: Map<string, { visibility: number | null; position: number | null; citationShare: number | null; sentiment: number | null; sov: number | null }>
}

const sameName = (a?: string, b?: string) => (a || '').toLowerCase() === (b || '').toLowerCase()

function brandStats(details: PromptDetails | null | undefined, bucketOf: (date: string) => string): BrandStats[] {
  const primary = details?.configuredBrands?.primary
  const list = [primary, ...(details?.configuredBrands?.competitors || [])].filter((b): b is DetailsBrand => !!b?.brand_name)
  return list.map((br) => {
    const vis = (details?.brandTimeSeries || []).find((s) => sameName(s.brand_name, br.brand_name))?.data || []
    const cit = (details?.citationShareSeries || []).find((s) => sameName(s.brand_name, br.brand_name))?.data || []

    type Acc = { visSum: number; visW: number; rankSum: number; rankN: number; cited: number; total: number; sSum: number; sN: number; sovOwn: number; sovAll: number }
    const blank = (): Acc => ({ visSum: 0, visW: 0, rankSum: 0, rankN: 0, cited: 0, total: 0, sSum: 0, sN: 0, sovOwn: 0, sovAll: 0 })
    const byBucket = new Map<string, Acc>()
    const all = blank()
    const at = (date: string) => { const k = bucketOf(date); if (!byBucket.has(k)) byBucket.set(k, blank()); return byBucket.get(k)! }
    vis.forEach((p) => {
      const w = p.total_executions || 1
      for (const a of [at(p.date), all]) {
        a.visSum += (p.visibility_score || 0) * w; a.visW += w
        if (p.rank != null && p.rank > 0) { a.rankSum += p.rank; a.rankN += 1 }
        // Weighted by scored mentions when the route sends the sums; a day's average otherwise (sample answers).
        if (p.sentiment_count != null) { a.sSum += p.sentiment_sum || 0; a.sN += p.sentiment_count }
        else if (p.sentiment != null) { a.sSum += p.sentiment; a.sN += 1 }
      }
    })
    if (br === primary) {
      ;(details?.sovSeries || []).forEach((p) => {
        for (const a of [at(p.date), all]) { a.sovOwn += p.brand_mentions || 0; a.sovAll += p.total_mentions || 0 }
      })
    }
    cit.forEach((p) => { for (const a of [at(p.date), all]) { a.cited += p.cited || 0; a.total += p.total || 0 } })

    const read = (a: Acc) => ({
      visibility: a.visW ? Math.round(a.visSum / a.visW) : null,
      position: a.rankN ? Math.round((a.rankSum / a.rankN) * 10) / 10 : null,
      citationShare: a.total ? Math.round((a.cited / a.total) * 1000) / 10 : null,
      sentiment: a.sN ? Math.round(a.sSum / a.sN) : null,
      sov: a.sovAll ? Math.round((a.sovOwn / a.sovAll) * 1000) / 10 : null,
    })
    const buckets = new Map([...byBucket.entries()].map(([k, a]) => [k, read(a)]))
    return { name: br.brand_name, domain: br.brand_domain || '', isPrimary: br === primary, ...read(all), buckets }
  })
}

const pct = (v: number | null) => (v == null ? '–' : `${v}%`)
const rank = (v: number | null) => (v == null ? '–' : `#${v}`)

export function PromptDrawer({ prompt, open, onClose, selectedDateRange, selectedPlatform, customDateRange }: PromptDrawerProps) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const sampleMode = useSampleMode()
  const qc = useQueryClient()
  const hover = useHoverIntent()
  // Resting on an answer starts loading it (and the drawer's code), so the click opens on data.
  const warmResponse = (id: string) => {
    void import('./ResponseDetailDrawer')
    if (!sampleMode) void qc.prefetchQuery(responseDetailQuery(id))
  }

  const [tab, setTab] = useState<BottomTab>('responses')
  const [agg, setAgg] = useState<Grain>('daily')
  const [localPlatform, setLocalPlatform] = useState(selectedPlatform || 'all')
  const [respPage, setRespPage] = useState(1)
  const [selectedResponse, setSelectedResponse] = useState<ExecutionRow | null>(null)
  const [groupBy, setGroupBy] = useState<'url' | 'domain'>('url')
  const [brandFilter, setBrandFilter] = useState<'all' | 'own' | 'competitor'>('all')
  const [rowFilters, setRowFilters] = useState<ActiveFilter[]>([])

  // A new prompt opens on Responses, page 1, with the page's platform.
  useEffect(() => {
    if (open && prompt?.id) {
      setTab('responses'); setSelectedResponse(null); setRespPage(1); setRowFilters([])
      setLocalPlatform(selectedPlatform || 'all')
    }
  }, [prompt?.id, open]) // eslint-disable-line react-hooks/exhaustive-deps

  const win = useMemo(() => windowFor(selectedDateRange, customDateRange), [selectedDateRange, customDateRange])
  useEffect(() => { setRespPage(1) }, [localPlatform, win.start_date, win.end_date])

  const details = useQuery({ ...promptDetailsQuery(prompt?.id, win, localPlatform, sampleMode), enabled: open && !!prompt?.id })
  // The same length of time just before, for the change beside each number (as on the Overview).
  const prevWin = useMemo<DayWindow>(() => {
    const start = parseISO(win.start_date), end = parseISO(win.end_date)
    const days = differenceInCalendarDays(end, start) + 1
    const prevEnd = subDays(start, 1)
    return { start_date: format(subDays(prevEnd, days - 1), 'yyyy-MM-dd'), end_date: format(prevEnd, 'yyyy-MM-dd') }
  }, [win.start_date, win.end_date])
  const prevDetails = useQuery({ ...promptDetailsQuery(prompt?.id, prevWin, localPlatform, sampleMode), enabled: open && !!prompt?.id && !sampleMode })
  const promptDetails: PromptDetails | null = details.data ?? null
  const loadingDetails = details.isLoading || (!details.data && details.isFetching)

  const { data: executionsData, isLoading: loadingResp } = usePromptExecutions({
    workspaceId, topicId: open ? prompt?.topic_id ?? null : null, promptId: open ? prompt?.id ?? null : null, dateRange: selectedDateRange, customDateRange,
    platform: localPlatform, light: true, page: respPage,
  })
  const responses: ExecutionRow[] = executionsData?.data || []
  const respTotal: number = executionsData?.total ?? 0

  /*
   * Citations: the Citations page's own payload and table, narrowed to this prompt by the
   * `prompt_id` scope, which every citations route resolves within the workspace.
   */
  const scope = prompt?.id ? `prompt_id=${prompt.id}` : undefined
  const citArgs = {
    topicId: 'all', dateRange: selectedDateRange, customDateRange, platform: localPlatform, workspaceId,
    contentTypeFilter: 'all', sourceTypeFilter: 'all',
  }
  const citQ = citationsTabQuery({ ...citArgs, scope, sampleMode: sampleMode })
  const cit = useQuery({ ...citQ, enabled: open && !!prompt?.id && tab === 'citations' && citQ.enabled !== false })
  const citationFields: FilterField[] = useMemo(() => [
    { key: 'domain', label: 'Domain', kind: 'text' },
    { key: 'title', label: 'Title or URL', kind: 'text' },
    { key: 'usedPercentage', label: 'Frequency', kind: 'number', unit: '%' },
    {
      key: 'mentionsBrand', label: 'Brand mentioned', kind: 'select',
      options: [
        { value: 'yes', label: 'Mentioned' },
        { value: 'no', label: 'Not mentioned' },
        { value: 'unknown', label: 'Not scanned yet' },
      ],
    },
  ], [])

  const exportCitations = () => {
    const params = new URLSearchParams({ ...win, export: 'csv', topic_id: 'all' })
    if (workspaceId) params.set('workspace_id', workspaceId)
    if (localPlatform !== 'all') params.set('model', localPlatform)
    if (brandFilter !== 'all') params.set('brand_filter', brandFilter)
    appendPromptScope(params, scope)
    window.open(`/api/ai-visibility/citations?${params}`, '_blank')
  }

  const bucketOf = (date: string) => {
    const d = parseISO(date.slice(0, 10))
    if (agg === 'weekly') return format(startOfWeek(d, { weekStartsOn: 1 }), 'yyyy-MM-dd')
    if (agg === 'monthly') return format(startOfMonth(d), 'yyyy-MM-01')
    return date.slice(0, 10)
  }
  const brands = useMemo(() => brandStats(promptDetails, bucketOf), [promptDetails, agg]) // eslint-disable-line react-hooks/exhaustive-deps
  const own = brands.find((b) => b.isPrimary)
  const prevOwn = useMemo(() => brandStats(prevDetails.data, (d) => d).find((b) => b.isPrimary), [prevDetails.data])

  /** % change against the previous period; a lower position is better, so its sign flips. */
  const change = (key: 'visibility' | 'sov' | 'citationShare' | 'sentiment' | 'position') => {
    const cur = own?.[key], prev = prevOwn?.[key]
    if (cur == null || prev == null || prev === 0) return null
    return key === 'position' ? ((prev - cur) / prev) * 100 : ((cur - prev) / Math.abs(prev)) * 100
  }
  const delta = (key: Parameters<typeof change>[0]) => <Delta value={change(key)} suffix="%" decimals={0} />

  // The Overview's headline-numbers-over-a-trend card, for your brand on this prompt.
  const metrics: MetricDef[] = [
    { key: 'visibility', label: 'Visibility', value: pct(own?.visibility ?? null), delta: delta('visibility'), axis: 'pct', format: 'percent' },
    { key: 'citationShare', label: 'Citation Share', value: pct(own?.citationShare ?? null), delta: delta('citationShare'), axis: 'pct', format: 'percent' },
    { key: 'sov', label: 'Share of Voice', value: pct(own?.sov ?? null), delta: delta('sov'), axis: 'pct', format: 'percent' },
    { key: 'sentiment', label: 'Avg Sentiment', value: own?.sentiment == null ? '–' : String(own.sentiment), delta: delta('sentiment'), axis: 'score', format: 'decimal' },
    { key: 'position', label: 'Avg Position', value: rank(own?.position ?? null), delta: delta('position'), axis: 'rank', format: 'position' },
  ]
  const chartData = useMemo(() => {
    if (!own) return []
    return [...own.buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, ...v }))
  }, [own])

  const competitors = useMemo(() => [...brands].sort((a, b) => (b.visibility ?? -1) - (a.visibility ?? -1)), [brands])

  if (!prompt) return null

  const loadingRows = (h = 'h-10') => <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className={`${h} w-full`} />)}</div>
  const topicName = promptDetails?.prompt?.topic_name || prompt.topic_name

  return (
    <>
      <Sheet open={open} onOpenChange={(o) => { if (!o) onClose() }}>
        <SheetContent size="xl">
          <SheetHeader>
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-background ring-1 ring-border">
                <ChatBubbleLeftRightIcon className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <SheetTitle className="line-clamp-2" title={prompt.prompt_text}>{prompt.prompt_text}</SheetTitle>
                {topicName && <p className="mt-0.5 truncate text-xs text-muted-foreground">{topicName}</p>}
              </div>
              <Select value={localPlatform} onValueChange={setLocalPlatform}>
                <SelectTrigger active={localPlatform !== 'all'} className="w-42.5 shrink-0"><SelectValue placeholder="Platforms" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Platforms</SelectItem>
                  {ANSWER_ENGINES.map((k) => (
                    <SelectItem key={k} value={k}>
                      <div className="flex items-center gap-2">
                        <Image src={platformLogo(k)} alt="" width={16} height={16} className="rounded-sm" />
                        <span>{platformName(k)}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </SheetHeader>

          <SheetBody className="space-y-5">
            <MetricChart
              metrics={metrics}
              data={chartData}
              xFormat={(d) => formatDate(d, agg)}
              defaultSelected={['citationShare', 'visibility']}
              axes={[
                { id: 'pct', format: 'percent', domain: [0, niceMax] },
                { id: 'rank', format: 'position', reversed: true, domain: [0, 'auto'] },
                { id: 'score', format: 'decimal', domain: [0, niceMax] },
              ]}
              columns={5}
              grain={{ value: agg, onChange: setAgg }}
              statsLoading={loadingDetails}
              loading={loadingDetails}
            />

            <Tabs value={tab} onValueChange={(v) => setTab(v as BottomTab)}>
              <TabsList variant="secondary">
                <TabsTrigger value="responses" count={respTotal || undefined}>Responses</TabsTrigger>
                <TabsTrigger value="citations" count={cit.data?.metrics?.totalSources || undefined}>Citations</TabsTrigger>
                <TabsTrigger value="competitors" count={competitors.length || undefined}>Competitors</TabsTrigger>
              </TabsList>
            </Tabs>

            {tab === 'responses' ? (
              loadingResp ? loadingRows('h-12') : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-40">Mentioned?</TableHead>
                        <TableHead className="w-27.5">Cited?</TableHead>
                        <TableHead className="w-22.5">Position</TableHead>
                        <TableHead>Mentions</TableHead>
                        <TableHead className="w-37.5">Platform</TableHead>
                        <TableHead className="w-20">Time</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {responses.map((r, i) => {
                        const detected = r.detected_brands || []
                        // Newest first, so a new day starts wherever the date changes.
                        const day = (r.executed_at || '').slice(0, 10)
                        const newDay = day && day !== (responses[i - 1]?.executed_at || '').slice(0, 10)
                        return (
                          <React.Fragment key={r.id}>
                          {newDay && (
                            <TableRow className="hover:bg-transparent">
                              <TableCell colSpan={6} className="bg-subtle text-xs font-medium text-foreground-secondary">{format(parseISO(day), 'EEEE, MMM dd, yyyy')}</TableCell>
                            </TableRow>
                          )}
                          <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedResponse(r)} {...hover(() => warmResponse(r.id))}>
                            <TableCell className="text-xs text-foreground-secondary"><StatusMark ok={!!r.brand_mentioned}>{r.brand_mentioned ? 'Mentioned' : 'Not Mentioned'}</StatusMark></TableCell>
                            <TableCell className="text-xs text-foreground-secondary">{r.brand_cited ? <StatusMark ok>Cited</StatusMark> : <span className="text-muted-foreground">-</span>}</TableCell>
                            <TableCell className="text-xs text-foreground-secondary">{r.brand_rank ? `#${r.brand_rank}` : '-'}</TableCell>
                            <TableCell>
                              <div className="flex items-center -space-x-1.5">
                                {detected.slice(0, 5).map((b, i) => (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    key={i}
                                    src={getBrandFavicon(b.brand_name, b.brand_domain)}
                                    alt={b.brand_name || ''}
                                    title={b.brand_name || ''}
                                    className="size-5 cursor-default rounded-full bg-background p-0.5 ring-1 ring-border"
                                    onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/default-favicon.svg' }}
                                  />
                                ))}
                                {detected.length > 5 && <span className="ml-1.5 text-xs text-muted-foreground" title={detected.slice(5).map((b) => b.brand_name).filter(Boolean).join(', ')}>+{detected.length - 5}</span>}
                              </div>
                            </TableCell>
                            <TableCell><div className="flex items-center gap-1.5 text-xs text-foreground-secondary"><Image src={platformLogo(r.model ?? '')} alt="" width={16} height={16} className="rounded-sm" />{platformName(r.model ?? '')}</div></TableCell>
                            <TableCell className="text-xs text-muted-foreground">{r.executed_at ? format(parseISO((r.executed_at || '').replace(' ', 'T')), 'HH:mm') : '-'}</TableCell>
                          </TableRow>
                          </React.Fragment>
                        )
                      })}
                      {responses.length === 0 && (
                        <TableRow><TableCell colSpan={6}><EmptyState variant="section" height="fit" art="chat" title="No answers yet" /></TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                  <Pager page={respPage} pageSize={RESP_PAGE} total={respTotal} onPage={setRespPage} noun="responses" className="mt-4" />
                </>
              )
            ) : tab === 'citations' ? (
              <NestedCitationsTable
                payload={cit.data}
                loading={cit.isLoading}
                refreshing={cit.isFetching && cit.isPlaceholderData}
                args={citArgs}
                selectedTopic="all"
                dateRange={win}
                selectedModel={localPlatform}
                primaryBrandDomain={promptDetails?.configuredBrands?.primary?.brand_domain ?? undefined}
                subTab={groupBy === 'domain' ? 'all-sources' : 'all-urls'}
                brandFilter={brandFilter}
                workspaceId={workspaceId}
                scope={scope}
                searchAlign="left"
                pinFirstColumn
                rowFilters={rowFilters}
                subToolbar={rowFilters.length ? <ConditionChips fields={citationFields} filters={rowFilters} onChange={setRowFilters} /> : null}
                onExport={exportCitations}
                toolbarRight={
                  <>
                    <ConditionFilter fields={citationFields} filters={rowFilters} onChange={setRowFilters} />
                    <Select value={groupBy} onValueChange={(v) => setGroupBy(v as 'url' | 'domain')}>
                      <SelectTrigger className="w-fit min-w-25 max-w-50"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="url">Group by URL</SelectItem>
                        <SelectItem value="domain">Group by Domain</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select value={brandFilter} onValueChange={(v) => setBrandFilter(v as 'all' | 'own' | 'competitor')}>
                      <SelectTrigger active={brandFilter !== 'all'} className="w-fit min-w-25 max-w-50"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All brands</SelectItem>
                        <SelectItem value="own">Own brand</SelectItem>
                        <SelectItem value="competitor">Competitors</SelectItem>
                      </SelectContent>
                    </Select>
                  </>
                }
              />
            ) : (
              loadingDetails ? loadingRows() : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Brand</TableHead>
                      <TableHead className="w-30 text-right">Visibility</TableHead>
                      <TableHead className="w-30 text-right">Citation Share</TableHead>
                      <TableHead className="w-30 text-right">Avg Position</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {competitors.map((b) => (
                      <TableRow key={b.name}>
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-2">
                            <Image src={getFaviconUrl(b.domain)} alt="" width={16} height={16} className="shrink-0 rounded-sm" unoptimized />
                            <span className="truncate text-sm text-foreground">{b.name}</span>
                            {b.isPrimary && <span className="shrink-0 text-xs text-muted-foreground">You</span>}
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-xs text-foreground-secondary">{pct(b.visibility)}</TableCell>
                        <TableCell className="text-right text-xs text-foreground-secondary">{pct(b.citationShare)}</TableCell>
                        <TableCell className="text-right text-xs text-foreground-secondary">{rank(b.position)}</TableCell>
                      </TableRow>
                    ))}
                    {competitors.length === 0 && (
                      <TableRow><TableCell colSpan={4}><EmptyState variant="section" height="fit" art="chat" title="No brands tracked yet" /></TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              )
            )}
          </SheetBody>
        </SheetContent>
      </Sheet>

      <ResponseDetailDrawer
        response={selectedResponse}
        open={!!selectedResponse}
        onClose={() => setSelectedResponse(null)}
        primaryBrandName={promptDetails?.configuredBrands?.primary?.brand_name}
        primaryBrandDomain={promptDetails?.configuredBrands?.primary?.brand_domain ?? undefined}
      />
    </>
  )
}
