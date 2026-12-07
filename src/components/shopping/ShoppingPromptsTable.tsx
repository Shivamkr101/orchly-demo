'use client'

/**
 * Shopping's prompt table: the AI Visibility prompt table's design (PromptsDataTable) with shopping's
 * own metrics, scoped by the topic rail. Topic rows are rebuilt from the underlying counts, never by
 * averaging percentages: a prompt with 3 runs must not weigh the same as one with 300.
 */

import React, { useMemo } from 'react'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { Badge } from '@/components/ui/badge'
import { CircularProgress } from '@/components/ui/circular-progress'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PromptTagsReadCell } from '@/components/ai-visibility/prompts/PromptTags'
import { promptLabelColumns } from '@/components/ai-visibility/prompts/PromptLabels'

export interface ShoppingPromptRow {
  prompt_id: string
  prompt_text: string
  topic_id: string
  topic_name: string
  executions: number
  shopping_executions: number
  own_executions?: number
  product_total: number
  mode_rate: number
  visibility?: number
  /** Prompt tag ids. Absent on a grouped row. */
  tag_ids?: string[]
  /** Branding and Intent labels. Absent on a grouped row. */
  branding?: string | null
  intent?: string | null
  /** Set on a grouped row: how many prompts it stands for. */
  promptCount?: number
}

export type ShoppingPromptGroupBy = 'prompt' | 'topic'

/** One row per topic, rebuilt from its prompts' counts. */
function groupByTopic(rows: ShoppingPromptRow[]): ShoppingPromptRow[] {
  const byTopic = new Map<string, ShoppingPromptRow[]>()
  for (const r of rows) {
    const key = r.topic_id || 'untopiced'
    if (!byTopic.has(key)) byTopic.set(key, [])
    byTopic.get(key)!.push(r)
  }
  return [...byTopic.entries()].map(([topicId, group]) => {
    const sum = (pick: (r: ShoppingPromptRow) => number) => group.reduce((t, r) => t + (pick(r) || 0), 0)
    const runs = sum((r) => r.executions)
    const shopping = sum((r) => r.shopping_executions)
    const own = sum((r) => r.own_executions ?? 0)
    return {
      prompt_id: `topic-${topicId}`,
      prompt_text: group[0].topic_name || 'Untitled topic',
      topic_id: topicId,
      topic_name: group[0].topic_name,
      promptCount: group.length,
      executions: runs,
      shopping_executions: shopping,
      own_executions: own,
      product_total: sum((r) => r.product_total),
      mode_rate: runs > 0 ? Math.round((shopping / runs) * 1000) / 10 : 0,
      visibility: shopping > 0 ? Math.round((own / shopping) * 1000) / 10 : 0,
    }
  })
}

export function ShoppingPromptsTable({
  data, loading, refreshing, groupBy = 'prompt', onGroupByChange, workspaceId,
}: {
  data: ShoppingPromptRow[]
  /** Shows each prompt's tags. Tags are edited on AI Visibility. */
  workspaceId?: string | null
  loading?: boolean
  /** A filter change is loading behind these rows. */
  refreshing?: boolean
  groupBy?: ShoppingPromptGroupBy
  onGroupByChange?: (next: ShoppingPromptGroupBy) => void
}) {
  const grouped = groupBy === 'topic'
  const rows = useMemo(() => (grouped ? groupByTopic(data) : data), [data, grouped])

  const columns = useMemo<ColumnDef<ShoppingPromptRow>[]>(() => [
    {
      id: 'prompt_text',
      accessorKey: 'prompt_text',
      header: grouped ? 'Topic' : 'Prompt',
      size: 420,
      meta: {
        label: grouped ? 'Topic' : 'Prompt',
        info: grouped
          ? 'A topic and every prompt in it, counted together.'
          : 'The question run against the shopping surfaces.',
      },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-foreground">{row.original.prompt_text}</span>
          {row.original.promptCount != null && (
            <Badge size="sm">{row.original.promptCount} {row.original.promptCount === 1 ? 'prompt' : 'prompts'}</Badge>
          )}
        </div>
      ),
    },
    ...(grouped ? [] : [{
      id: 'topic_name',
      accessorKey: 'topic_name',
      header: 'Topic',
      size: 160,
      meta: { label: 'Topic', info: 'The topic this prompt belongs to.' },
      cell: ({ row }) => <span className="block truncate text-sm text-foreground-secondary">{row.original.topic_name || '-'}</span>,
    } as ColumnDef<ShoppingPromptRow>,
    ...promptLabelColumns<ShoppingPromptRow>(workspaceId, { readOnly: true }), {
      id: 'tags',
      header: 'Tags',
      size: 180,
      enableSorting: false,
      meta: { label: 'Tags', wrap: true, info: 'Your own labels for prompts, set in AI Visibility.' },
      cell: ({ row }) => <PromptTagsReadCell workspaceId={workspaceId} ids={row.original.tag_ids} />,
    } as ColumnDef<ShoppingPromptRow>]),
    {
      id: 'visibility',
      accessorKey: 'visibility',
      header: 'Visibility',
      size: 120,
      meta: {
        align: 'center',
        label: 'Visibility',
        info: {
          body: 'How often your products appear in shopping mode for this prompt.',
          formula: 'Shopping responses with your product ÷ all shopping responses',
        },
      },
      cell: ({ row }) => <div className="flex justify-center"><CircularProgress value={row.original.visibility ?? 0} showLabel /></div>,
    },
    {
      id: 'mode_rate',
      accessorKey: 'mode_rate',
      header: 'Mode Rate',
      size: 170,
      meta: {
        align: 'right',
        label: 'Mode Rate',
        info: {
          body: "Share of this prompt's runs that triggered shopping mode.",
          formula: 'Responses with a shopping carousel ÷ all responses',
        },
      },
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-2">
          <Progress value={row.original.mode_rate || 0} className="hidden w-16 sm:block" />
          <span className="w-12 text-right text-sm tabular-nums text-foreground">{(row.original.mode_rate || 0).toFixed(1)}%</span>
        </div>
      ),
    },
    {
      id: 'shopping_executions',
      accessorKey: 'shopping_executions',
      header: 'Shopping Runs',
      size: 140,
      meta: { align: 'right', label: 'Shopping Runs', info: 'Runs of this prompt that came back with a shopping carousel.' },
      cell: ({ row }) => <span className="text-sm tabular-nums text-foreground">{row.original.shopping_executions.toLocaleString()}</span>,
    },
    {
      id: 'product_total',
      accessorKey: 'product_total',
      header: 'Products',
      size: 110,
      meta: { align: 'right', label: 'Products', info: 'Product cards returned across this prompt’s shopping responses.' },
      cell: ({ row }) => <span className="text-sm tabular-nums text-foreground">{row.original.product_total.toLocaleString()}</span>,
    },
  ], [grouped, workspaceId])

  const onExport = () => exportToCsv('shopping-prompts', [
    { key: 'prompt_text', label: grouped ? 'Topic' : 'Prompt' },
    { key: 'topic_name', label: 'Topic' },
    { key: 'visibility', label: 'Visibility %' },
    { key: 'mode_rate', label: 'Mode Rate %' },
    { key: 'shopping_executions', label: 'Shopping Runs' },
    { key: 'product_total', label: 'Products' },
  ], rows)

  return (
    <DataTable<ShoppingPromptRow>
      columns={columns}
      rows={rows}
      loading={loading}
      refreshing={refreshing}
      getRowId={(r) => r.prompt_id}
      key={groupBy}
      pageSize={25}
      initialSort={{ colId: 'visibility', dir: 'desc' }}
      searchable
      searchPlaceholder="Search prompts…"
      stickyHeader
      toolbarRight={(
        <>
          {onGroupByChange && (
            <Select value={groupBy} onValueChange={(v) => onGroupByChange(v as ShoppingPromptGroupBy)}>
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
      empty={{
        title: grouped ? 'No topics yet' : 'No shopping prompts yet',
        description: grouped
          ? 'Topics group the questions we ask. Add one in AI Visibility settings.'
          : 'Prompts that ask for products land here once they run.',
      }}
    />
  )
}
