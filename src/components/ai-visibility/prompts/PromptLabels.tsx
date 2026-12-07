'use client'
import {
  BookOpenIcon,
  CheckBadgeIcon,
  CheckIcon,
  GlobeAltIcon,
  ScaleIcon,
  ShoppingCartIcon,
  ArrowPathIcon,
} from '@heroicons/react/24/outline'

/**
 * A prompt's two fixed labels, Branding and Intent: the option lists (shared by the filters, the
 * table cells and the bulk dialog), the click-to-change cell, and its read-only twin.
 *
 * Both are set automatically; a choice here pins it (`*_source: 'user'`) until "Reset to automatic".
 */

import React, { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/toast'
import type { ColumnDef } from '@/components/ui/data-table'
import { useSampleMode } from '@/lib/edition/sample'

export type PromptLabelKind = 'branding' | 'intent'
export type PromptLabelSource = 'auto' | 'user'

type Icon = React.ComponentType<React.SVGProps<SVGSVGElement>>
export interface PromptLabelOption { value: string; label: string; icon: Icon }

export const BRANDING_OPTIONS: PromptLabelOption[] = [
  { value: 'branded', label: 'Branded', icon: CheckBadgeIcon },
  { value: 'non_branded', label: 'Non-branded', icon: GlobeAltIcon },
]

export const INTENT_OPTIONS: PromptLabelOption[] = [
  { value: 'informational', label: 'Informational', icon: BookOpenIcon },
  { value: 'commercial', label: 'Commercial', icon: ScaleIcon },
  { value: 'transactional', label: 'Transactional', icon: ShoppingCartIcon },
]

export const LABEL_OPTIONS: Record<PromptLabelKind, PromptLabelOption[]> = {
  branding: BRANDING_OPTIONS,
  intent: INTENT_OPTIONS,
}

export const labelName = (kind: PromptLabelKind, value?: string | null) =>
  LABEL_OPTIONS[kind].find((o) => o.value === value)?.label

/** Sets one label on prompts. `'auto'` hands it back to automatic labelling. */
export async function setPromptLabel(workspaceId: string, promptIds: string[], kind: PromptLabelKind, value: string) {
  const res = await fetch('/api/ai-visibility/prompts/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace_id: workspaceId, prompt_ids: promptIds, [kind]: value }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || 'Something went wrong')
  return json as { updated: number }
}

/** Icon + label, or a muted "Labelling…" while intent has not been worked out yet. */
export function PromptLabelValue({ kind, value }: { kind: PromptLabelKind; value?: string | null }) {
  const sampleMode = useSampleMode()
  const opt = LABEL_OPTIONS[kind].find((o) => o.value === value)
  // Sample prompts are never labelled, so "Labelling…" there would wait forever.
  if (!opt) return <span className="truncate text-sm text-muted-foreground">{sampleMode ? '–' : 'Labelling…'}</span>
  const Icon = opt.icon
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{opt.label}</span>
    </span>
  )
}

/** A prompt's Branding or Intent, changeable in place. Read-only in sample mode. */
function PromptLabelCell({ workspaceId, promptId, kind, value, source }: {
  workspaceId?: string | null
  promptId: string
  kind: PromptLabelKind
  value?: string | null
  source?: PromptLabelSource | null
}) {
  const sampleMode = useSampleMode()
  const live = !sampleMode && !!workspaceId
  const qc = useQueryClient()
  // The picked value shows at once, until the refetched prompt list brings the saved one.
  const [draft, setDraft] = useState<{ value: string | null; source: PromptLabelSource } | null>(null)

  useEffect(() => { setDraft(null) }, [value, source])

  const shown = draft ? draft.value : value
  const shownSource = draft ? draft.source : source

  if (!live) return <PromptLabelValue kind={kind} value={value} />

  const choose = async (next: string) => {
    if (next !== 'auto' && next === shown && shownSource === 'user') return
    setDraft(next === 'auto' ? { value: shown ?? null, source: 'auto' } : { value: next, source: 'user' })
    try {
      await setPromptLabel(workspaceId!, [promptId], kind, next)
      qc.invalidateQueries({ queryKey: ['ai-prompts'] })
      qc.invalidateQueries({ queryKey: ['shopping-prompts'] })
    } catch (e) {
      setDraft(null)
      toast.error(`Could not set ${kind}`, { description: (e as Error).message })
    }
  }

  return (
    // Stops clicks here (and in the portalled menu, which bubbles through React) opening the row.
    <div className="w-full min-w-0" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="flex min-h-7 w-full min-w-0 cursor-pointer items-center py-1 text-left">
            <PromptLabelValue kind={kind} value={shown} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {shownSource === 'user' && <DropdownMenuLabel>Set by you</DropdownMenuLabel>}
          {LABEL_OPTIONS[kind].map((o) => (
            <DropdownMenuItem key={o.value} onSelect={() => void choose(o.value)}>
              <o.icon />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {shown === o.value && <CheckIcon />}
            </DropdownMenuItem>
          ))}
          {shownSource === 'user' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void choose('auto')}>
                <ArrowPathIcon />
                Reset to automatic
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** The label fields a prompt row carries. */
export interface PromptLabelFields {
  branding?: string | null
  branding_source?: PromptLabelSource | null
  intent?: string | null
  intent_source?: PromptLabelSource | null
}

const LABEL_INFO: Record<PromptLabelKind, string> = {
  branding: 'Whether the prompt names your brand.',
  intent: 'What the asker wants: to learn, to compare options, or to buy.',
}

/** Branding and Intent columns for a prompt table. `readOnly` drops the menu (Shopping). */
export function promptLabelColumns<T extends PromptLabelFields & { id?: string }>(
  workspaceId?: string | null,
  { readOnly = false }: { readOnly?: boolean } = {},
): ColumnDef<T, unknown>[] {
  return (['branding', 'intent'] as const).map((kind) => ({
    id: kind,
    accessorKey: kind,
    header: kind === 'branding' ? 'Branding' : 'Intent',
    size: 150,
    enableSorting: false,
    meta: {
      label: kind === 'branding' ? 'Branding' : 'Intent',
      info: `${LABEL_INFO[kind]} Set automatically; ${readOnly ? 'change it in AI Visibility prompts.' : 'click to change it.'}`,
    },
    cell: ({ row }: { row: { original: T } }) => readOnly ? (
      <PromptLabelValue kind={kind} value={row.original[kind]} />
    ) : (
      <PromptLabelCell
        workspaceId={workspaceId}
        promptId={row.original.id ?? ''}
        kind={kind}
        value={row.original[kind]}
        source={row.original[`${kind}_source`]}
      />
    ),
  }) as ColumnDef<T, unknown>)
}
