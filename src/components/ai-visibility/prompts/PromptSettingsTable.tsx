'use client'
import { PencilIcon, TrashIcon, PlayIcon } from '@heroicons/react/24/outline'

/**
 * "My Prompts" on the AI-visibility settings page, on the shared DataTable.
 *
 * Replaces a list of bordered cards where each row laid its own metadata out inline. As a table the
 * columns line up down the page, prompts can be sorted, and the topic, models and market are
 * readable at a glance rather than only inside the edit dialog.
 */

import React, { useMemo } from 'react'
import Image from 'next/image'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { PromptTagCell } from './PromptTags'
import { useBulkPromptActions } from './PromptBulkActions'
import { promptLabelColumns, type PromptLabelSource } from './PromptLabels'

export interface SettingsPromptRow {
  id: string
  prompt_text: string
  topic_id: string
  topic_name?: string
  priority?: number
  country?: string | null
  target_models?: string[] | null
  enabled: boolean
  tag_ids?: string[]
  branding?: string | null
  branding_source?: PromptLabelSource | null
  intent?: string | null
  intent_source?: PromptLabelSource | null
}

export interface ModelOption {
  id: string
  name: string
  icon: string
}

const flag = (code?: string | null) =>
  code && code.length === 2
    ? String.fromCodePoint(...[...code.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)))
    : null

export function PromptSettingsTable({
  rows, loading, models, defaultModels, executingPromptId, showTopicColumn = true,
  toolbar, toolbarRight, onExecute, onEdit, onDelete, onToggle, workspaceId,
}: {
  rows: SettingsPromptRow[]
  /** Turns on the editable Tags column and bulk tagging. */
  workspaceId?: string | null
  loading?: boolean
  models: ModelOption[]
  /** Used when a prompt has no explicit target_models of its own. */
  defaultModels: string[]
  executingPromptId?: string | null
  /** Hidden when the rail already scopes the table to one topic. */
  showTopicColumn?: boolean
  toolbar?: React.ReactNode
  toolbarRight?: React.ReactNode
  onExecute: (id: string) => void
  onEdit: (row: SettingsPromptRow) => void
  onDelete: (id: string) => void
  onToggle: (row: SettingsPromptRow) => void
}) {
  const bulk = useBulkPromptActions<SettingsPromptRow>({
    workspaceId,
    idOf: (r) => r.id,
    tagIdsOf: (r) => r.tag_ids,
    enabledOf: (r) => r.enabled,
    topicIdOf: (r) => r.topic_id,
  })

  const columns = useMemo<ColumnDef<SettingsPromptRow, unknown>[]>(() => {
    const cols: ColumnDef<SettingsPromptRow, unknown>[] = [
      {
        id: 'prompt_text',
        accessorKey: 'prompt_text',
        header: 'Prompt',
        size: 420,
        meta: { label: 'Prompt', info: 'The question sent to each selected platform on this prompt’s schedule.' },
        cell: ({ row }) => (
          <div className="flex w-full min-w-0 items-center gap-2 overflow-hidden">
            <span className={cn('truncate text-sm', row.original.enabled ? 'text-foreground' : 'text-muted-foreground')}>
              {row.original.prompt_text}
            </span>
          </div>
        ),
      },
    ]

    if (showTopicColumn) {
      cols.push({
        id: 'topic_name',
        accessorKey: 'topic_name',
        header: 'Topic',
        size: 220,
        meta: { label: 'Topic', info: 'The topic this prompt belongs to. Topics group prompts so their scores can be compared.' },
        cell: ({ row }) => <span className="truncate text-sm text-foreground-secondary">{row.original.topic_name || '-'}</span>,
      })
    }

    cols.push(
      {
        id: 'target_models',
        header: 'Tracked Models',
        size: 180,
        enableSorting: false,
        meta: {
          align: 'center',
          label: 'Tracked Models',
          info: 'The platforms this prompt runs on. A prompt limited to two platforms produces very different visibility from one running on six, so this is what its scores actually cover.',
        },
        cell: ({ row }) => {
          const ids = row.original.target_models?.length ? row.original.target_models : defaultModels
          return (
            <div className="flex items-center justify-center gap-1">
              {ids.map((id) => {
                const model = models.find((m) => m.id === id)
                if (!model) return null
                return (
                  <Tooltip key={id}>
                    <TooltipTrigger asChild>
                      <Image
                        src={model.icon}
                        alt={model.name}
                        width={16}
                        height={16}
                        className="shrink-0 cursor-default rounded-sm"
                        unoptimized
                      />
                    </TooltipTrigger>
                    <TooltipContent>{model.name}</TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
          )
        },
      },
    )

    cols.push(...promptLabelColumns<SettingsPromptRow>(workspaceId))

    cols.push(
      {
        id: 'tags',
        header: 'Tags',
        size: 200,
        enableSorting: false,
        meta: { label: 'Tags', wrap: true, info: 'Your own labels for prompts. Filter any AI Visibility or Shopping page by them.' },
        cell: ({ row }) => <PromptTagCell workspaceId={workspaceId} promptId={row.original.id} tagIds={row.original.tag_ids} />,
      },
      {
        id: 'country',
        accessorKey: 'country',
        header: 'Location',
        size: 110,
        meta: {
          align: 'center',
          label: 'Location',
          info: 'The market this prompt is run for. Answers differ by country, so the same question can score differently in each.',
        },
        cell: ({ row }) => {
          const code = row.original.country
          if (!code) return <span className="text-sm text-muted-foreground">-</span>
          return (
            <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
              <span aria-hidden>{flag(code)}</span>
              {code.toUpperCase()}
            </span>
          )
        },
      },
      {
        id: 'enabled',
        accessorKey: 'enabled',
        header: 'Status',
        size: 130,
        meta: { align: 'center', label: 'Status', info: 'Paused prompts keep their history but stop running, and stop consuming your prompt allowance.' },
        cell: ({ row }) => (
          <div className="flex items-center justify-center gap-2" onClick={(e) => e.stopPropagation()}>
            <Badge tone={row.original.enabled ? 'green' : 'gray'}>{row.original.enabled ? 'Active' : 'Paused'}</Badge>
            <Switch checked={row.original.enabled} onCheckedChange={() => onToggle(row.original)} />
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        size: 120,
        enableSorting: false,
        enableHiding: false,
        meta: { align: 'right', label: 'Actions' },
        cell: ({ row }) => (
          // Run is hover-only: it is a test action, not something to invite on every row.
          <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Run now"
                  className="opacity-0 transition-opacity group-hover/row:opacity-100"
                  onClick={() => onExecute(row.original.id)}
                  disabled={executingPromptId === row.original.id}
                >
                  {executingPromptId === row.original.id ? <Spinner /> : <PlayIcon />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>Run this prompt now, for testing</TooltipContent>
            </Tooltip>
            <Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => onEdit(row.original)}>
              <PencilIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={() => onDelete(row.original.id)}>
              <TrashIcon />
            </Button>
          </div>
        ),
      },
    )

    return cols
  }, [models, defaultModels, executingPromptId, showTopicColumn, onExecute, onEdit, onDelete, onToggle, workspaceId])

  const onExport = () => exportToCsv('prompts-settings', [
    { key: 'prompt_text', label: 'Prompt' },
    { key: 'topic_name', label: 'Topic' },
    { key: 'target_models', label: 'Tracked Models' },
    { key: 'country', label: 'Location' },
    { key: 'enabled', label: 'Status' },
  ], rows.map((r) => ({
    ...r,
    target_models: (r.target_models?.length ? r.target_models : defaultModels).join(' | '),
    enabled: r.enabled ? 'Active' : 'Paused',
  })))

  return (
    <>
    <DataTable<SettingsPromptRow>
        columns={columns}
        rows={rows}
        loading={loading}
        getRowId={(r) => r.id}
        pageSize={25}
        searchable
        searchPlaceholder="Search prompts…"
        toolbar={toolbar}
        toolbarRight={<>{toolbarRight}<ExportButton onClick={onExport} /></>}
        enableRowSelection={bulk.actions.length > 0}
        rowActions={bulk.actions}
        actionsPlacement="footer"
        empty={{ title: 'No prompts yet', description: 'Add the questions your buyers ask and we run them on a schedule.' }}
      />
    {bulk.dialog}
    </>
  )
}
