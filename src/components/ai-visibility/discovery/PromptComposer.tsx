'use client'
/**
 * The one editor for draft prompts (Research, Write custom prompts, Import CSV, onboarding): a topic
 * rail beside a table, or tabs above fewer columns in the compact variant. The owner keeps the drafts
 * (usePromptDrafts) and saves them; nothing is written from here.
 */
import { PlusIcon } from '@heroicons/react/24/outline'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { DataTable, SELECT_COLUMN_ID, type ColumnDef } from '@/components/ui/data-table'
import { nextOptionColor } from '@/components/ui/option-color'
import { usePromptTags, type PromptTag, type TagColor } from '@/hooks/usePromptTags'
import { cn } from '@/lib/utils'
import type { Branding, DiscoveryResult, Intent, Market } from '@/lib/prompt-discovery/types'
import type { PromptLabelKind } from '../prompts/PromptLabels'
import { LabelCell, MarketCell, MenuCell, ModelsCell, PromptTextCell, TagsCell, draftTagId } from './ComposerCells'
import { TopicRail, TopicTabs } from './ComposerTopics'
import { SelectedCount, SplitSummary } from './ComposerStatus'
import { emptyRow, plural, type DraftRow, type PromptDrafts } from './drafts'

export { ComposerStatus } from './ComposerStatus'

type Variant = 'full' | 'compact'

/** A dialog holding the full composer: wider than the largest dialog size, so every column fits beside the rail. */
export const COMPOSER_DIALOG_CLASS = 'max-w-[88rem]'

export function PromptComposer({
  drafts, workspaceId, markets, allowedModels, variant = 'full', initialTopic = 'all', className,
}: {
  drafts: PromptDrafts
  /** For the workspace's tags and their colours. */
  workspaceId?: string | null
  /** Markets in play; the first is the default for new rows. */
  markets: Market[]
  /** The plan's platforms: new rows get all of them; others show as locked. */
  allowedModels: string[]
  variant?: Variant
  /** Unused; onboarding still passes a discovery run's sources. */
  sources?: DiscoveryResult['sources']
  /** 'all' or a topic key. */
  initialTopic?: string
  className?: string
}) {
  const compact = variant === 'compact'
  const { data: workspaceTags = [] } = usePromptTags(workspaceId)
  const [selected, setSelected] = useState(initialTopic)
  const [addingTopic, setAddingTopic] = useState(false)

  // A removed topic sends the view back to All.
  useEffect(() => {
    if (selected !== 'all' && !drafts.topics.some((t) => t.key === selected)) setSelected('all')
  }, [drafts.topics, selected])

  const defaultCountry = markets[0]?.country || 'US'
  const defaults = { country: defaultCountry, models: allowedModels }
  const multiMarket = markets.length > 1 || drafts.rows.some((r) => r.country !== defaultCountry)
  // Always there in the dialogs, filled with the workspace's market; onboarding shows it only when it varies.
  const showMarket = !compact || multiMarket
  const showTopic = selected === 'all'

  const visible = useMemo(
    () => (selected === 'all' ? drafts.rows : drafts.rows.filter((r) => r.topicKey === selected)),
    [drafts.rows, selected],
  )

  // Tags the workspace has, plus names so far only on drafts (created on save).
  const allTags = useMemo(() => {
    const list: PromptTag[] = [...workspaceTags]
    for (const r of drafts.rows) for (const name of r.tags) {
      if (!list.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
        list.push({ id: draftTagId(name), name, color: nextOptionColor(list.length) as TagColor, prompt_count: 0 })
      }
    }
    return list
  }, [workspaceTags, drafts.rows])

  const addTopic = (name: string) => {
    const key = drafts.addTopic(name)
    if (!key) return
    setSelected(key)
    // A new topic starts with a row to type in.
    if (!drafts.rows.some((r) => r.topicKey === key)) drafts.insertRows([emptyRow(key, defaults)])
  }

  const addPrompt = () => {
    const topic = selected !== 'all' ? selected : drafts.topics[0]?.key
    if (!topic) { setAddingTopic(true); return }
    drafts.insertRows([emptyRow(topic, defaults)])
  }

  // The height the table may take in the dialog: its area less the Add prompt row under it.
  const fitRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = fitRef.current
    if (compact || !el) return
    const measure = () => setFit(Math.max(160, el.clientHeight - (addRef.current?.offsetHeight ?? 0) - 8))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [compact])

  /*
   * The columns are memoised and read live data through this ref: the table renders cells as
   * components, so a new cell function per render would remount every editor and drop focus mid-word.
   */
  const live = useRef({ drafts, allTags, allowedModels, markets, defaults, visible })
  live.current = { drafts, allTags, allowedModels, markets, defaults, visible }

  const allSelected = visible.length > 0 && visible.every((r) => r.selected)
  const someSelected = visible.some((r) => r.selected)
  const selectState = allSelected ? true : someSelected ? 'indeterminate' as const : false
  const selectRef = useRef(selectState)
  selectRef.current = selectState

  const columns = useMemo<ColumnDef<DraftRow, unknown>[]>(() => {
    const L = () => live.current
    const setLabel = (row: DraftRow, kind: PromptLabelKind, value: string | null) =>
      L().drafts.patchRow(row.key, kind === 'branding'
        ? { branding: value as Branding | null, brandingEdited: value != null && value !== row.original.branding }
        : { intent: value as Intent | null, intentEdited: value != null && value !== row.original.intent })

    const cols: (ColumnDef<DraftRow, unknown> | false)[] = [
      {
        // The select column's id, so the table pins it together with Prompt when scrolling sideways.
        id: SELECT_COLUMN_ID,
        size: 40,
        minSize: 40,
        enableSorting: false,
        enableHiding: false,
        meta: { align: 'center', label: 'Select' },
        header: () => (
          <div className="flex items-center justify-center">
            <Checkbox
              checked={selectRef.current}
              onCheckedChange={(v) => L().drafts.setSelected(L().visible.map((r) => r.key), !!v)}
              aria-label="Select all prompts"
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="flex items-center justify-center">
            <Checkbox
              checked={row.original.selected}
              onCheckedChange={(v) => L().drafts.patchRow(row.original.key, { selected: !!v })}
              aria-label="Select prompt"
            />
          </div>
        ),
      },
      {
        id: 'text',
        header: 'Prompt',
        // Wide enough that most prompts take one or two lines; the rest of the row scrolls sideways.
        size: compact ? 340 : 400,
        enableSorting: false,
        meta: { wrap: true },
        cell: ({ row }) => {
          const r = row.original
          const manual = r.source === 'manual' || r.source === 'csv'
          const { drafts: d, defaults: def, visible: vis } = L()
          return (
            <PromptTextCell
              value={r.text}
              autoFocus={d.focusKey === r.key}
              onFocused={() => d.setFocusKey(null)}
              onChange={(text) => d.patchRow(r.key, { text })}
              onEnter={manual ? () => d.insertRows([{ ...emptyRow(r.topicKey, def), country: r.country, models: r.models, tags: r.tags }], r.key) : undefined}
              onPasteLines={(first, rest) => {
                d.patchRow(r.key, { text: first })
                d.insertRows(rest.map((t) => ({ ...emptyRow(r.topicKey, def, t), country: r.country, models: r.models })), r.key)
              }}
              onRemove={() => d.removeRow(r.key)}
              onBackspaceEmpty={r.source === 'manual' && vis.length > 1 ? () => {
                const i = vis.findIndex((x) => x.key === r.key)
                const prev = vis[i - 1] ?? vis[i + 1]
                d.removeRow(r.key)
                if (prev) d.setFocusKey(prev.key)
              } : undefined}
            />
          )
        },
      },
      showTopic && {
        id: 'topic',
        header: 'Topic',
        size: 150,
        enableSorting: false,
        cell: ({ row }) => {
          const { drafts: d } = L()
          const topic = d.topics.find((t) => t.key === row.original.topicKey)
          return (
            <MenuCell
              value={row.original.topicKey}
              options={d.topics.map((t) => ({ value: t.key, label: t.name }))}
              onChange={(topicKey) => d.patchRow(row.original.key, { topicKey })}
            >
              <span className="truncate text-sm" title={topic?.name}>{topic?.name ?? 'Pick a topic'}</span>
            </MenuCell>
          )
        },
      },
      ...(['branding', 'intent'] as const).map((kind): ColumnDef<DraftRow, unknown> => ({
        id: kind,
        header: kind === 'branding' ? 'Branding' : 'Intent',
        // Fits the longest label ("Non-branded", "Transactional") with its icon.
        size: kind === 'branding' ? 150 : 160,
        enableSorting: false,
        cell: ({ row }) => <LabelCell row={row.original} kind={kind} onChange={(v) => setLabel(row.original, kind, v)} />,
      })),
      {
        id: 'tags',
        header: 'Tags',
        size: 140,
        enableSorting: false,
        meta: { wrap: true },
        cell: ({ row }) => (
          <TagsCell
            tags={row.original.tags}
            all={L().allTags}
            onChange={(tags) => L().drafts.patchRow(row.original.key, { tags })}
          />
        ),
      },
      showMarket && {
        id: 'market',
        header: 'Market',
        size: 110,
        enableSorting: false,
        cell: ({ row }) => (
          <MarketCell
            country={row.original.country}
            markets={L().markets}
            onChange={(country) => L().drafts.patchRow(row.original.key, { country })}
          />
        ),
      },
      {
        id: 'models',
        header: 'Models',
        size: 120,
        enableSorting: false,
        cell: ({ row }) => (
          <ModelsCell
            models={row.original.models}
            allowed={L().allowedModels}
            onChange={(models) => L().drafts.patchRow(row.original.key, { models })}
          />
        ),
      },
    ]
    return cols.filter((c): c is ColumnDef<DraftRow, unknown> => !!c)
  }, [compact, showTopic, showMarket])

  const addRow = (
    <div ref={addRef} className="flex shrink-0 items-center gap-2">
      <Button variant="ghost" size="sm" onClick={addPrompt}>
        <PlusIcon />
        Add prompt
      </Button>
    </div>
  )

  const table = (
    <DataTable
      columns={columns}
      rows={visible}
      getRowId={(r) => r.key}
      pagination={false}
      virtualize={false}
      enableReorder={false}
      enableHideColumns={false}
      pinFirstColumn
      rowHeight={44}
      // In the dialogs the table scrolls inside the space it has, so its sideways scrollbar and header stay in view.
      height={compact ? undefined : fit ?? undefined}
      empty={{
        title: drafts.topics.length ? 'No prompts here yet' : 'Start with a topic',
        description: drafts.topics.length ? 'Add one below.' : 'Prompts are grouped by topic. Add one, then write its prompts.',
      }}
    />
  )

  const header = (
    // Held at the split strip's height, so the table does not shift when the strip comes and goes.
    <div className="flex min-h-6.5 min-w-0 items-center justify-between gap-4">
      <SelectedCount drafts={drafts} />
      <SplitSummary drafts={drafts} />
    </div>
  )

  if (compact) {
    return (
      <div className={cn('flex min-w-0 flex-col gap-3', className)}>
        {header}
        <TopicTabs
          drafts={drafts}
          selected={selected}
          onSelect={setSelected}
          adding={addingTopic}
          setAdding={setAddingTopic}
          onAddTopic={addTopic}
        />
        <div className="flex min-w-0 flex-col gap-2">
          {table}
          {addRow}
        </div>
      </div>
    )
  }

  return (
    <div className={cn('flex min-h-0 flex-1 border-t border-border', className)}>
      <TopicRail
        drafts={drafts}
        selected={selected}
        onSelect={setSelected}
        adding={addingTopic}
        setAdding={setAddingTopic}
        onAddTopic={addTopic}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3 py-4 pl-5">
        {header}
        <div ref={fitRef} className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {table}
          {addRow}
        </div>
      </div>
    </div>
  )
}

/**
 * Closing a dialog that holds drafts asks first, so a stray Escape or click outside does not throw
 * away a list someone has been editing. Returns the dialog's onOpenChange.
 */
export function useGuardedClose(onOpenChange: (open: boolean) => void, { dirty, busy, count }: {
  dirty: boolean
  busy?: boolean
  /** Drafts that would be lost, for the question. */
  count: number
}) {
  const confirm = useConfirm()
  return async (open: boolean) => {
    if (open) return onOpenChange(true)
    if (busy) return
    if (dirty && count > 0 && !(await confirm({
      title: `Discard ${plural(count, 'prompt')}?`,
      description: 'Nothing has been added yet.',
      action: 'Discard',
    }))) return
    onOpenChange(false)
  }
}
