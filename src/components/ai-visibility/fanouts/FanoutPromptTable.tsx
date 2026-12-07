'use client'
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { EmptyState } from '@/components/ui/empty-state'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { useSampleMode } from '@/lib/edition/sample'
import { useBrandFilter } from '../BrandFilterContext'
import { fanoutPromptQueriesQuery, type FanoutByPrompt } from '../fanout-queries'
import { CopyButton, ModelIcons, SubTable, SubTableSkeleton, type DayParams } from './FanoutTableParts'

export function FanoutPromptTable({
  rows,
  loading,
  refreshing,
  workspaceId,
  dateParams,
  selectedPlatform,
}: {
  rows: FanoutByPrompt[]
  loading?: boolean
  refreshing?: boolean
  workspaceId: string
  dateParams: DayParams
  selectedPlatform: string
}) {
  const columns = useMemo<ColumnDef<FanoutByPrompt, unknown>[]>(() => [
    {
      id: 'prompt',
      accessorKey: 'prompt_text',
      header: 'Prompt',
      size: 480,
      meta: { label: 'Prompt' },
      cell: ({ row }) => (
        <div className="group flex items-center gap-2 min-w-0">
          <MagnifyingGlassIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm font-medium text-foreground">{row.original.prompt_text}</span>
          <CopyButton text={row.original.prompt_text} className="shrink-0 opacity-0 group-hover:opacity-100" />
        </div>
      ),
    },
    {
      id: 'times_shown',
      accessorKey: 'times_shown',
      header: 'Executions',
      size: 120,
      meta: {
        align: 'right', label: 'Executions',
        info: 'How many times this prompt was answered in the selected period, counting each platform separately.',
      },
      cell: ({ row }) => <span className="text-sm text-foreground">{row.original.times_shown.toLocaleString()}</span>,
    },
    {
      id: 'fanout_query_count',
      accessorKey: 'fanout_query_count',
      header: 'Unique Queries',
      size: 140,
      meta: {
        align: 'right', label: 'Unique Queries',
        info: 'How many different searches the models ran to answer this prompt. A high count means the question takes research, which is where being the cited source pays off.',
      },
      cell: ({ row }) => <span className="text-sm text-foreground">{row.original.fanout_query_count}</span>,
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

  const onExport = () => exportToCsv('fanout-prompts', [
    { key: 'prompt_text', label: 'Prompt' },
    { key: 'times_shown', label: 'Executions' },
    { key: 'fanout_query_count', label: 'Unique Queries' },
    { key: 'models', label: 'Models' },
  ], rows.map((r) => ({ ...r, models: (r.models || []).join(' | ') })))

  return (
    <DataTable<FanoutByPrompt>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      toolbarRight={<ExportButton onClick={onExport} />}
      getRowId={(r) => r.prompt_id}
      searchable
      stickyHeader
      searchPlaceholder="Search prompts…"
      pageSize={25}
      initialSort={{ colId: 'times_shown', dir: 'desc' }}
      renderSubRow={(row) => (
        <PromptDetailPanel
          row={row}
          workspaceId={workspaceId}
          dateParams={dateParams}
          selectedPlatform={selectedPlatform}
        />
      )}
      empty={{ title: 'No prompts with fan-out yet', description: 'Only prompts answered with a web search have fan-out queries.' }}
    />
  )
}

/** Fan-out queries produced by one prompt. Loaded when the row opens, not before. */
function PromptDetailPanel({
  row,
  workspaceId,
  dateParams,
  selectedPlatform,
}: {
  row: FanoutByPrompt
  workspaceId: string
  dateParams: DayParams
  selectedPlatform: string
}) {
  const brandCtx = useBrandFilter()
  const simBrandDomain = brandCtx?.isSimulating ? (brandCtx.activeBrand?.domain || undefined) : undefined
  const sampleMode = useSampleMode()
  const { data: promptQueriesData, isLoading } = useQuery(fanoutPromptQueriesQuery({
    workspaceId, promptId: row.prompt_id, win: dateParams, platform: selectedPlatform, brandDomain: simBrandDomain, sampleMode: sampleMode,
  }))

  const queries = promptQueriesData?.queries || []

  if (isLoading) return <SubTableSkeleton />
  if (!queries.length) {
    return (
      <EmptyState
        variant="section"
        height="fit"
        art="search"
        title="No fan-out queries yet"
      />
    )
  }

  return (
    <SubTable
      header={['#', 'Query', 'Count']}
      rows={queries.map((q, idx) => ({
        key: q.query_normalized,
        index: idx + 1,
        models: q.models || [],
        text: q.query_text,
        count: q.times_used,
      }))}
    />
  )
}
