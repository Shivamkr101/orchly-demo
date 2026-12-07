'use client'

/**
 * Flat prompt table on the shared DataTable, beside the topic rail. Flat because the rail already
 * groups by topic, and nesting prompts under topic rows would sort the topics, never the prompts.
 */

import React, { useMemo } from 'react'
import Image from 'next/image'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { useHoverIntent } from '../hover-intent'
import { CircularProgress } from '@/components/ui/circular-progress'
import { SentimentBadge } from '@/components/ui/sentiment-badge'
import { Delta } from '@/components/ui/delta'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { getBrandFavicon } from '@/lib/favicon'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PromptTagCell } from './PromptTags'
import { useBulkPromptActions } from './PromptBulkActions'
import { promptLabelColumns, type PromptLabelSource } from './PromptLabels'

export interface PromptRow {
  id: string
  prompt_text: string
  topic_id?: string
  topic_name?: string
  visibility: number
  sentiment?: number | null
  avgPosition?: number | null
  totalExecutions: number
  topBrands: { name: string; domain?: string }[]
  relevancy?: number
  country?: string | null
  next_run_at?: string | null
  shareOfVoice?: number
  webSearchRate?: number | null
  enabled?: boolean
  // Raw counts, so a topic row can be aggregated from the parts rather than by averaging percentages.
  ownMentions?: number
  allMentions?: number
  brandMentions?: number
  fanoutExecutions?: number
  reportingExecutions?: number
  prevOwnMentions?: number
  prevAllMentions?: number
  prevBrandMentions?: number
  prevExecutions?: number
  prevFanoutExecutions?: number
  prevReportingExecutions?: number
  /** Point changes against the previous window. Null where there is nothing to compare. */
  changes?: {
    visibility: number | null
    sentiment: number | null
    avg_rank: number | null
    share_of_voice: number | null
    web_search_rate: number | null
  } | null
  /** Set on a grouped row: how many prompts it stands for. */
  promptCount?: number
  /** Prompt tag ids. Absent on a grouped row. */
  tag_ids?: string[]
  /** Branding and Intent labels. Absent on a grouped row. */
  branding?: string | null
  branding_source?: PromptLabelSource | null
  intent?: string | null
  intent_source?: PromptLabelSource | null
}

/*
 * The change chips are point differences, not percent-of-percent: visibility going 20% to 30% is "+10",
 * because a relative change on a rate makes small numbers look dramatic (5% to 6% would read as +20%).
 * The chip lives in ui/delta-chip so the rank tracker reads identically.
 */

export type PromptGroupBy = 'prompt' | 'topic'

/*
 * One row per topic, aggregated from its prompts.
 *
 * Every metric is rebuilt from the underlying counts, never from the per-prompt percentages: a prompt
 * with 3 answers must not weigh the same as one with 300. Visibility is brand mentions over answers,
 * SOV is own mentions over all brand mentions, and the web-search rate uses only the executions on
 * platforms that report searches.
 */
function groupByTopic(rows: PromptRow[]): PromptRow[] {
  const byTopic = new Map<string, PromptRow[]>()
  for (const r of rows) {
    const key = r.topic_id || 'untopiced'
    if (!byTopic.has(key)) byTopic.set(key, [])
    byTopic.get(key)!.push(r)
  }

  return [...byTopic.entries()].map(([topicId, group]) => {
    const sum = (pick: (r: PromptRow) => number) => group.reduce((t, r) => t + (pick(r) || 0), 0)
    const answers = sum((r) => r.totalExecutions)
    const brandMentions = sum((r) => r.brandMentions ?? 0)
    const ownMentions = sum((r) => r.ownMentions ?? 0)
    const allMentions = sum((r) => r.allMentions ?? 0)
    const fanoutExecs = sum((r) => r.fanoutExecutions ?? 0)
    const reportingExecs = sum((r) => r.reportingExecutions ?? 0)

    // Rank and sentiment are averages, weighted by the answers behind each prompt.
    const weighted = (pick: (r: PromptRow) => number | null | undefined) => {
      let num = 0, den = 0
      for (const r of group) {
        const v = pick(r)
        if (v == null || Number.isNaN(v)) continue
        num += v * (r.totalExecutions || 1)
        den += r.totalExecutions || 1
      }
      return den > 0 ? num / den : null
    }

    const brands = new Map<string, { name: string; domain?: string }>()
    for (const r of group) for (const b of r.topBrands || []) if (!brands.has(b.name)) brands.set(b.name, b)

    const prevAnswers = sum((r) => r.prevExecutions ?? 0)
    const prevBrandMentions = sum((r) => r.prevBrandMentions ?? 0)
    const prevOwn = sum((r) => r.prevOwnMentions ?? 0)
    const prevAll = sum((r) => r.prevAllMentions ?? 0)
    const prevFanout = sum((r) => r.prevFanoutExecutions ?? 0)
    const prevReporting = sum((r) => r.prevReportingExecutions ?? 0)

    const rate = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null)
    const points = (now: number | null, before: number | null) =>
      now == null || before == null ? null : Math.round((now - before) * 10) / 10

    const visibilityNow = answers > 0 ? Math.round((brandMentions / answers) * 100) : 0
    const sovNow = allMentions > 0 ? Math.round((ownMentions / allMentions) * 1000) / 10 : 0
    const searchNow = reportingExecs > 0 ? Math.round((fanoutExecs / reportingExecs) * 1000) / 10 : null
    const sentimentNow = weighted((r) => r.sentiment)
    const rankNow = weighted((r) => r.avgPosition)
    const prevSentiment = weighted((r) => (r.changes?.sentiment != null && r.sentiment != null ? r.sentiment - r.changes.sentiment : null))
    const prevRank = weighted((r) => (r.changes?.avg_rank != null && r.avgPosition != null ? r.avgPosition - r.changes.avg_rank : null))

    const nextRuns = group.map((r) => r.next_run_at).filter(Boolean) as string[]
    const countries = new Set(group.map((r) => r.country).filter(Boolean) as string[])

    return {
      id: `topic-${topicId}`,
      prompt_text: group[0].topic_name || 'Untitled topic',
      topic_id: topicId,
      topic_name: group[0].topic_name,
      promptCount: group.length,
      visibility: answers > 0 ? Math.round((brandMentions / answers) * 100) : 0,
      sentiment: weighted((r) => r.sentiment),
      avgPosition: weighted((r) => r.avgPosition),
      totalExecutions: answers,
      topBrands: [...brands.values()].slice(0, 5),
      shareOfVoice: allMentions > 0 ? Math.round((ownMentions / allMentions) * 1000) / 10 : 0,
      webSearchRate: reportingExecs > 0 ? Math.round((fanoutExecs / reportingExecs) * 1000) / 10 : null,
      // One country for the whole topic only when every prompt in it shares one.
      country: countries.size === 1 ? [...countries][0] : null,
      next_run_at: nextRuns.length ? nextRuns.sort()[0] : null,
      enabled: group.some((r) => r.enabled !== false),
      changes: {
        visibility: points(visibilityNow, prevAnswers > 0 ? Math.round((prevBrandMentions / prevAnswers) * 100) : null),
        sentiment: points(sentimentNow, prevSentiment),
        avg_rank: points(rankNow, prevRank),
        share_of_voice: points(sovNow, rate(prevOwn, prevAll)),
        web_search_rate: points(searchNow, rate(prevFanout, prevReporting)),
      },
    } as PromptRow
  })
}

/** Brand favicons for the brands named in this prompt's answers. */
function MentionedBrands({ brands }: { brands: PromptRow['topBrands'] }) {
  const shown = brands.slice(0, 4)
  const extra = brands.length - shown.length
  if (!brands.length) return <span className="text-sm text-muted-foreground">-</span>
  return (
    <div className="flex items-center justify-center gap-1">
      {shown.map((b, i) => (
        <Tooltip key={`${b.name}-${i}`}>
          <TooltipTrigger asChild>
            <Image
              src={getBrandFavicon(b.name, b.domain)}
              alt={b.name}
              width={20}
              height={20}
              className="shrink-0 cursor-default rounded-sm"
              unoptimized
            />
          </TooltipTrigger>
          <TooltipContent>{b.name}</TooltipContent>
        </Tooltip>
      ))}
      {extra > 0 && <span className="text-xs text-muted-foreground tabular-nums">+{extra}</span>}
    </div>
  )
}

/** "in 4h" / "in 3d", or "due" once the scheduled time has passed. */
function relativeRun(iso: string) {
  const ms = new Date(iso).getTime() - Date.now()
  if (Number.isNaN(ms)) return '-'
  if (ms <= 0) return 'due'
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `in ${mins}m`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `in ${hours}h`
  return `in ${Math.round(hours / 24)}d`
}

const COUNTRY_FLAG = (code?: string | null) => {
  if (!code || code.length !== 2) return null
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)))
}

export function PromptsDataTable({
  rows, loading, refreshing, toolbar, toolbarRight, onPromptClick, onPromptIntent, groupBy = 'prompt', onGroupByChange, workspaceId,
}: {
  rows: PromptRow[]
  /** Rows on screen are from the previous filter while new ones load. */
  refreshing?: boolean
  /** The pointer rested on a prompt: warm its drawer. */
  onPromptIntent?: (row: PromptRow) => void
  /** Turns on the editable Tags column and bulk tagging. */
  workspaceId?: string | null
  loading?: boolean
  toolbar?: React.ReactNode
  toolbarRight?: React.ReactNode
  onPromptClick?: (row: PromptRow) => void
  groupBy?: PromptGroupBy
  onGroupByChange?: (next: PromptGroupBy) => void
}) {
  const grouped = groupBy === 'topic'
  const tableRows = useMemo(() => (grouped ? groupByTopic(rows) : rows), [rows, grouped])
  const bulk = useBulkPromptActions<PromptRow>({
    workspaceId,
    idOf: (r) => r.id,
    tagIdsOf: (r) => r.tag_ids,
    enabledOf: (r) => r.enabled,
    topicIdOf: (r) => r.topic_id,
  })
  const hover = useHoverIntent()
  const columns = useMemo<ColumnDef<PromptRow, unknown>[]>(() => [
    {
      id: 'prompt_text',
      accessorKey: 'prompt_text',
      header: grouped ? 'Topic' : 'Prompt',
      size: 420,
      meta: {
        label: grouped ? 'Topic' : 'Prompt',
        info: grouped
          ? 'A topic, with every metric rebuilt from its prompts rather than averaged: a prompt with three answers does not weigh the same as one with three hundred.'
          : 'The question sent to every selected AI platform. Click a row to see each answer and the sources it cited.',
      },
      cell: ({ row }) => (
        <div
          className="flex w-full min-w-0 items-center gap-2 overflow-hidden"
          {...(!grouped && onPromptIntent ? hover(() => onPromptIntent(row.original)) : {})}
        >
          <span className="truncate text-sm text-foreground">{row.original.prompt_text}</span>
          {row.original.promptCount != null && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {row.original.promptCount} prompt{row.original.promptCount === 1 ? '' : 's'}
            </span>
          )}
          {!grouped && row.original.enabled === false && (
            <Badge>Paused</Badge>
          )}
        </div>
      ),
    },
    {
      id: 'visibility',
      accessorKey: 'visibility',
      header: 'Visibility',
      size: 140,
      meta: {
        align: 'right',
        label: 'Visibility',
        info: {
          body: 'How often your brand is named in the answers to this prompt. The chip is the change against the previous period of the same length, in percentage points: 20% to 30% shows +10.',
          formula: '(Answers Mentioning You / Answers to This Prompt) × 100',
        },
      },
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1.5">
          <CircularProgress value={row.original.visibility} showLabel size={22} strokeWidth={2.5} />
          {/* Fixed slot, so a row without a change chip keeps its ring on the same line as one with. */}
          <span className="flex w-12 justify-start">
            <Delta value={row.original.changes?.visibility} suffix="%" />
          </span>
        </div>
      ),
    },
    {
      id: 'sentiment',
      accessorKey: 'sentiment',
      header: 'Sentiment',
      size: 140,
      meta: { align: 'right', label: 'Sentiment', info: 'How favourably your brand reads in these answers, from 0 to 100. Blank means no sentiment was detected yet.' },
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1.5">
          <SentimentBadge sentiment={row.original.sentiment ?? null} />
          <span className="flex w-9 justify-start">
            <Delta value={row.original.changes?.sentiment} />
          </span>
        </div>
      ),
    },
    {
      id: 'avgPosition',
      accessorKey: 'avgPosition',
      header: 'Position',
      size: 120,
      meta: { align: 'right', label: 'Position', info: 'Average place your brand is named in an answer. 1 is first, and lower is better.' },
      cell: ({ row }) => {
        const p = row.original.avgPosition
        if (p == null || Number.isNaN(p)) return <span className="text-sm text-muted-foreground">-</span>
        return (
          <span className="inline-flex items-baseline justify-end gap-1.5">
            <span className="text-sm text-foreground tabular-nums">#{Number(p).toFixed(1)}</span>
            <span className="flex w-9 justify-start">
              <Delta value={row.original.changes?.avg_rank} lowerIsBetter />
            </span>
          </span>
        )
      },
    },
    {
      id: 'shareOfVoice',
      accessorKey: 'shareOfVoice',
      header: 'SOV',
      size: 130,
      meta: {
        align: 'right',
        label: 'SOV',
        info: {
          body: 'Share of voice within this prompt: how much of the brand talk in these answers is yours rather than a rival’s. The chip is the change in percentage points against the previous period.',
          formula: '(Your Mentions / All Brand Mentions in This Prompt) × 100',
        },
      },
      cell: ({ row }) => (
        <span className="inline-flex items-baseline justify-end gap-1.5">
          <span className="text-sm text-foreground tabular-nums">{(row.original.shareOfVoice ?? 0).toFixed(1)}%</span>
          <span className="flex w-12 justify-start">
            <Delta value={row.original.changes?.share_of_voice} suffix="%" />
          </span>
        </span>
      ),
    },
    {
      id: 'webSearchRate',
      accessorKey: 'webSearchRate',
      header: 'Web Search',
      size: 150,
      meta: {
        align: 'right',
        label: 'Web Search',
        info: {
          body: 'How often a model ran a live web search to answer this prompt instead of relying on memory. Searched answers are the winnable ones, because a citation can only be earned where the model actually reads a page. The chip is the change in percentage points against the previous period.',
          formula: 'Measured only on platforms that publish their searches. A dash means none of the platforms in view do.',
        },
      },
      cell: ({ row }) => {
        const r = row.original.webSearchRate
        if (r == null) return <span className="text-sm text-muted-foreground">-</span>
        return (
          <span className="inline-flex items-baseline justify-end gap-1.5">
            <span className="text-sm text-foreground tabular-nums">{r}%</span>
            <span className="flex w-12 justify-start">
              <Delta value={row.original.changes?.web_search_rate} suffix="%" />
            </span>
          </span>
        )
      },
    },
    {
      id: 'topBrands',
      header: 'Mentions',
      size: 140,
      enableSorting: false,
      meta: { align: 'center', label: 'Mentions', info: 'The brands named in this prompt’s answers, yours included. A crowded cell means a contested question.' },
      cell: ({ row }) => <MentionedBrands brands={row.original.topBrands || []} />,
    },
    // Labels and tags belong to prompts, so a topic row has none of its own.
    ...(grouped ? [] : promptLabelColumns<PromptRow>(workspaceId)),
    ...(grouped ? [] : [{
      id: 'tags',
      header: 'Tags',
      size: 200,
      enableSorting: false,
      meta: { label: 'Tags', wrap: true, info: 'Your own labels for prompts. Filter any AI Visibility or Shopping page by them.' },
      cell: ({ row }) => (
        <PromptTagCell workspaceId={workspaceId} promptId={row.original.id} tagIds={row.original.tag_ids} />
      ),
    } as ColumnDef<PromptRow, unknown>]),
    {
      id: 'country',
      accessorKey: 'country',
      header: 'Location',
      size: 100,
      meta: { align: 'center', label: 'Location', info: 'The market this prompt is run for. Answers differ by country, so the same question can score differently in each.' },
      cell: ({ row }) => {
        const code = row.original.country
        if (!code) return <span className="text-sm text-muted-foreground">-</span>
        return (
          <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
            <span aria-hidden>{COUNTRY_FLAG(code)}</span>
            {code.toUpperCase()}
          </span>
        )
      },
    },
    {
      id: 'next_run_at',
      accessorKey: 'next_run_at',
      header: 'Next Run',
      size: 130,
      meta: { align: 'right', label: 'Next Run', info: 'When this prompt is scheduled to run again. Paused prompts show a dash.' },
      cell: ({ row }) => {
        if (row.original.enabled === false || !row.original.next_run_at) {
          return <span className="text-sm text-muted-foreground">-</span>
        }
        return <span className="text-sm text-foreground-secondary tabular-nums">{relativeRun(row.original.next_run_at)}</span>
      },
    },
  ], [grouped, workspaceId, onPromptIntent, hover])

  const onExport = () => exportToCsv('prompts', [
    { key: 'prompt_text', label: 'Prompt' },
    { key: 'topic_name', label: 'Topic' },
    { key: 'visibility', label: 'Visibility %' },
    { key: 'sentiment', label: 'Sentiment' },
    { key: 'avgPosition', label: 'Avg Position' },
    { key: 'shareOfVoice', label: 'SOV %' },
    { key: 'webSearchRate', label: 'Web Search %' },
    { key: 'country', label: 'Location' },
    { key: 'next_run_at', label: 'Next Run' },
  ], tableRows.map((r) => ({ ...r, sentiment: r.sentiment ?? '', avgPosition: r.avgPosition ?? '' })))

  return (
    <>
    <DataTable<PromptRow>
        columns={columns}
        rows={tableRows}
        loading={loading}
        refreshing={refreshing}
        getRowId={(r) => r.id}
        key={groupBy}
        pageSize={25}
        initialSort={{ colId: 'visibility', dir: 'desc' }}
        searchable
        searchPlaceholder="Search prompts…"
        stickyHeader
        toolbar={toolbar}
        toolbarRight={(
          <>
            {toolbarRight}
            {onGroupByChange && (
              <Select value={groupBy} onValueChange={(v) => onGroupByChange(v as PromptGroupBy)}>
                <SelectTrigger className="w-42.5"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="prompt">Group by prompt</SelectItem>
                  <SelectItem value="topic">Group by topic</SelectItem>
                </SelectContent>
              </Select>
            )}
            <ExportButton onClick={onExport} />
          </>
        )}
        onRowClick={grouped ? undefined : onPromptClick}
        enableRowSelection={!grouped && bulk.actions.length > 0}
        rowActions={bulk.actions}
        actionsPlacement="footer"
        empty={{
          title: grouped ? 'No topics yet' : 'No prompts yet',
          description: grouped
            ? 'Topics group the questions we ask each model.'
            : 'Add the questions your buyers ask and we run them on a schedule.',
        }}
      />
    {bulk.dialog}
    </>
  )
}
