/**
 * Date windows, the shared prompt scope and the helpers every AI Visibility query builds its key and
 * params from.
 */

import { startOfDay, endOfDay, startOfMonth, endOfMonth, subDays } from 'date-fns'

import { useSampleMode } from '@/lib/edition/sample'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { usePromptTagFilter, usePromptTagFilterStore, appendPromptScope, scopeToString } from '@/stores/prompt-tag-filter-store'
import { dayRange, rangeKey } from '@/lib/dates/calendar'

export { appendPromptScope }

export interface DayWindow { start_date: string; end_date: string }
export type MaybeRange = { from?: Date; to?: Date } | null | undefined

/** A DateRangePicker preset as concrete dates, computed exactly as the picker computes it. */
function presetRange(value: string, now = new Date()): { from: Date; to: Date } {
  switch (value) {
    case 'today': return { from: startOfDay(now), to: endOfDay(now) }
    case 'thisMonth': return { from: startOfMonth(now), to: endOfMonth(now) }
    case 'lastMonth': {
      const last = subDays(startOfMonth(now), 1)
      return { from: startOfMonth(last), to: endOfMonth(last) }
    }
    default: return { from: startOfDay(subDays(now, parseInt(value) || 14)), to: endOfDay(now) }
  }
}

/** The filter's concrete dates: the picker's range when it passed one, else the preset's. */
export function resolveRange(dateRange: string, custom?: MaybeRange): { from: Date; to: Date } {
  return custom?.from && custom?.to ? { from: custom.from, to: custom.to } : presetRange(dateRange)
}

/** The filter as API params, in calendar days. */
export function windowFor(dateRange: string, custom?: MaybeRange): DayWindow {
  const r = resolveRange(dateRange, custom)
  return dayRange(r.from, r.to)
}

/** A window's query-key part. */
export const dayWindowKey = (w: DayWindow) => `${w.start_date}..${w.end_date}`

/** The filter as one string for a query key. */
export function windowKey(dateRange: string, custom?: MaybeRange): string {
  const r = resolveRange(dateRange, custom)
  return rangeKey(r.from, r.to)
}

// Prompt scope (Tags, Branding, Intent)

/**
 * The shared prompt scope as a stable query string, or undefined when none is chosen or sample answers are shown.
 * Doubles as the query-key part; add it to requests with `appendPromptScope`.
 */
export function usePromptScope(workspaceId?: string | null) {
  const sampleMode = useSampleMode()
  const currentId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const { scope } = usePromptTagFilter(workspaceId || currentId)
  return sampleMode ? undefined : scope
}

/** The same scope read outside React (hover prefetch), so a prefetch builds the hook's key. */
export function readPromptScope(workspaceId: string | null | undefined, sampleMode: boolean): string | undefined {
  if (sampleMode || !workspaceId) return undefined
  const s = usePromptTagFilterStore.getState()
  const p: Record<string, string> = {}
  const tags = s.byWorkspace[workspaceId] ?? []
  const branding = s.brandingByWorkspace?.[workspaceId] ?? []
  const intent = s.intentByWorkspace?.[workspaceId] ?? []
  if (tags.length) p.tag_id = tags.join(',')
  if (branding.length) p.branding = branding.join(',')
  if (intent.length) p.intent = intent.join(',')
  return scopeToString(p)
}

/** Adds brand_name / brand_domain for a brand JSON value; 'primary' and 'all' add nothing. */
export function appendBrand(params: URLSearchParams, brand?: string | null) {
  if (!brand || brand === 'all' || brand === 'primary') return
  try {
    const b = JSON.parse(brand)
    params.append('brand_name', b.name || '')
    params.append('brand_domain', b.domain || '')
  } catch {
    params.append('brand_name', brand)
  }
}
