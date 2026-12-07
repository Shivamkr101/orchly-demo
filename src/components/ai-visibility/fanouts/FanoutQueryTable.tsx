'use client'
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { EmptyState } from '@/components/ui/empty-state'
import { CircularProgress } from '@/components/ui/circular-progress'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { useSampleMode } from '@/lib/edition/sample'
import { usePromptScope } from '@/hooks/useAIVisibilityData'
import { fanoutDetailsQuery, type FanoutByQuery } from '../fanout-queries'
import { CopyButton, ModelIcons, SubTable, SubTableSkeleton, type DayParams } from './FanoutTableParts'

interface UniquePromptDetail {
  prompt_id: string
  prompt_text: string
  models: string[]
  citation_urls: string[]
  execution_count: number
}

export function FanoutQueryTable({
  rows,
  loading,
  refreshing,
  workspaceId,
  dateParams,
  selectedPlatform,
}: {
  rows: FanoutByQuery[]
  loading?: boolean
  refreshing?: boolean
  workspaceId: string
  dateParams: DayParams
  selectedPlatform: string
}) {
  const columns = useMemo<ColumnDef<FanoutByQuery, unknown>[]>(() => [
    {
      id: 'query',
      accessorKey: 'query_text',
      header: 'Query',
      size: 460,
      meta: { label: 'Query' },
      cell: ({ row }) => (
        <div className="group flex items-center gap-2 min-w-0">
          <MagnifyingGlassIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm font-medium text-foreground">{row.original.query_text}</span>
          <CopyButton text={row.original.query_text} className="shrink-0 opacity-0 group-hover:opacity-100" />
        </div>
      ),
    },
    {
      id: 'times_used',
      accessorKey: 'times_used',
      header: 'Times Used',
      size: 120,
      meta: {
        align: 'right', label: 'Times Used',
        info: 'How many answers ran this exact search. A search many answers reach for is a question the models keep coming back to.',
      },
      cell: ({ row }) => <span className="text-sm text-foreground">{row.original.times_used.toLocaleString()}</span>,
    },
    {
      id: 'prompt_count',
      accessorKey: 'prompt_count',
      header: 'Prompts',
      size: 100,
      meta: {
        align: 'right', label: 'Prompts',
        info: 'How many of your tracked prompts led a model to run this search. A search shared by several prompts sits at the centre of your topic.',
      },
      cell: ({ row }) => <span className="text-sm text-foreground">{row.original.prompt_count}</span>,
    },
    {
      id: 'visibility_score',
      accessorKey: 'visibility_score',
      header: 'Visibility',
      size: 120,
      meta: {
        align: 'right', label: 'Visibility',
        info: {
          body: 'How often your brand was mentioned in the answers that ran this search. If a search is used often but your visibility is low, publish a page that answers that exact search. That is how you get picked up in these answers.',
          formula: '(Answers Mentioning You / Answers Running This Search) × 100',
        },
      },
      cell: ({ row }) => {
        const v = Number(row.original.visibility_score) || 0
        return (
          <div className="flex justify-end">
            <CircularProgress
              value={v}
              size={22}
              strokeWidth={2.5}
              showLabel
            />
          </div>
        )
      },
    },
    {
      id: 'models',
      header: 'Models',
      size: 130,
      enableSorting: false,
      meta: {
        align: 'right', label: 'Models',
        info: 'The AI platforms that ran this search. Only platforms that publish the searches behind their answers appear here, so a model missing from this list may still have answered the prompt.',
      },
      cell: ({ row }) => <div className="flex justify-end"><ModelIcons models={row.original.models || []} alignRight /></div>,
    },
  ], [])

  const onExport = () => exportToCsv('fanout-queries', [
    { key: 'query_text', label: 'Query' },
    { key: 'times_used', label: 'Times Used' },
    { key: 'prompt_count', label: 'Prompts' },
    { key: 'models', label: 'Models' },
    { key: 'visibility_score', label: 'Visibility %' },
  ], rows.map((r) => ({ ...r, models: (r.models || []).join(' | ') })))

  return (
    <DataTable<FanoutByQuery>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      toolbarRight={<ExportButton onClick={onExport} />}
      getRowId={(r) => r.query_normalized}
      searchable
      stickyHeader
      searchPlaceholder="Search queries…"
      pageSize={25}
      initialSort={{ colId: 'times_used', dir: 'desc' }}
      renderSubRow={(row) => (
        <QueryDetailPanel
          row={row}
          workspaceId={workspaceId}
          dateParams={dateParams}
          selectedPlatform={selectedPlatform}
        />
      )}
      empty={{ title: 'No fan-out queries yet', description: 'The searches models run behind an answer appear here.' }}
    />
  )
}

/** Prompts that produced one fan-out query. Loaded when the row opens, not before. */
function QueryDetailPanel({
  row,
  workspaceId,
  dateParams,
  selectedPlatform,
}: {
  row: FanoutByQuery
  workspaceId: string
  dateParams: DayParams
  selectedPlatform: string
}) {
  const sampleMode = useSampleMode()
  const promptScope = usePromptScope(workspaceId)
  const { data: detailData, isLoading: detailLoading } = useQuery(fanoutDetailsQuery({
    workspaceId, queryNormalized: row.query_normalized, win: dateParams, platform: selectedPlatform, scope: promptScope, sampleMode: sampleMode,
  }))

  const executions = useMemo(() => detailData?.executions || [], [detailData])

  // One line per prompt, not per execution: the same prompt run on four models is one row with
  // four model icons.
  const uniquePrompts = useMemo<UniquePromptDetail[]>(() => {
    const map = new Map<string, UniquePromptDetail>()
    executions.forEach((exec) => {
      if (!map.has(exec.prompt_id)) {
        map.set(exec.prompt_id, {
          prompt_id: exec.prompt_id,
          prompt_text: exec.prompt_text,
          models: [],
          citation_urls: [],
          execution_count: 0,
        })
      }
      const p = map.get(exec.prompt_id)!
      p.execution_count++
      if (!p.models.includes(exec.model)) p.models.push(exec.model)
      ;(exec.citation_urls || []).forEach((url) => {
        if (!p.citation_urls.includes(url)) p.citation_urls.push(url)
      })
    })
    return Array.from(map.values())
  }, [executions])

  if (detailLoading) return <SubTableSkeleton />
  if (!uniquePrompts.length) {
    return (
      <EmptyState
        variant="section"
        height="fit"
        art="chat"
        title="No prompts yet"
      />
    )
  }

  return (
    <SubTable
      header={['#', 'Prompt', 'Count']}
      rows={uniquePrompts.map((p, idx) => ({
        key: p.prompt_id,
        index: idx + 1,
        models: p.models,
        text: p.prompt_text,
        count: p.execution_count,
      }))}
    />
  )
}
