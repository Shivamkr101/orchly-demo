/**
 * Draft prompts for the PromptComposer: the row and topic shapes every way of adding prompts shares,
 * the builders for each starting point, the draft state hook, and the one save (POST
 * /api/ai-visibility/prompts/batch). Topics are keyed locally so a new topic can be renamed before it
 * exists; existing ones carry their id.
 */

import { useCallback, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { promptLimitsQuery, type PromptLimits } from '@/hooks/useAIVisibilityData'
import { toast } from '@/components/ui/toast'
import { refreshSubscriptionData } from '@/hooks/useSubscriptionData'
import type {
  Branding, DiscoveredPrompt, DiscoveryResult, Intent, Market, PromptSource,
} from '@/lib/prompt-discovery/types'

type DraftSource = PromptSource | 'manual' | 'csv'

export interface DraftTopic {
  key: string
  /** Set when the topic already exists in the workspace. */
  id?: string
  name: string
}

export interface DraftRow {
  key: string
  selected: boolean
  text: string
  topicKey: string
  country: string
  /** Null: left to automatic labelling on save. */
  branding: Branding | null
  brandingEdited: boolean
  intent: Intent | null
  intentEdited: boolean
  /** Tag names; new ones are created on save. */
  tags: string[]
  models: string[]
  source: DraftSource
  sourceText?: string
  sourceWeight?: number
  /** The labels the row arrived with, so changing back is not counted as an edit. */
  original: { branding: Branding | null; intent: Intent | null }
}

export interface DraftState {
  topics: DraftTopic[]
  rows: DraftRow[]
}

let seq = 0
export const draftKey = (prefix = 'd') => `${prefix}${++seq}-${Math.random().toString(36).slice(2, 7)}`

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

// Builders

export interface ExistingTopic { id: string; name: string }

/** Topics for existing workspace topics, in their own order. */
export function topicsFromExisting(existing: ExistingTopic[]): DraftTopic[] {
  return existing.map((t) => ({ key: `id:${t.id}`, id: t.id, name: t.name }))
}

/** Finds a topic by name (case and spacing ignored) or makes a new one, appending it to `topics`. */
function topicFor(topics: DraftTopic[], name: string, id?: string): DraftTopic {
  const byId = id ? topics.find((t) => t.id === id) : undefined
  if (byId) return byId
  const byName = topics.find((t) => norm(t.name) === norm(name))
  if (byName) return byName
  const t: DraftTopic = id ? { key: `id:${id}`, id, name } : { key: draftKey('t'), name: name.trim() }
  topics.push(t)
  return t
}

export function emptyRow(topicKey: string, defaults: { country: string; models: string[] }, text = ''): DraftRow {
  return {
    key: draftKey(),
    selected: true,
    text,
    topicKey,
    country: defaults.country,
    branding: null,
    brandingEdited: false,
    intent: null,
    intentEdited: false,
    tags: [],
    models: [...defaults.models],
    source: 'manual',
    original: { branding: null, intent: null },
  }
}

/** A discovery run as drafts: every prompt selected, every plan model on. */
export function draftsFromResult(result: DiscoveryResult, existing: ExistingTopic[] = []): DraftState {
  const topics: DraftTopic[] = []
  for (const t of result.topics) {
    const known = t.id ? existing.find((e) => e.id === t.id) : existing.find((e) => norm(e.name) === norm(t.name))
    topicFor(topics, known?.name ?? t.name, known?.id ?? t.id)
  }
  const rows = result.prompts.map((p: DiscoveredPrompt): DraftRow => {
    const known = p.topicId ? undefined : existing.find((e) => norm(e.name) === norm(p.topic))
    const topic = topicFor(topics, p.topic, p.topicId ?? known?.id)
    return {
      key: p.key || draftKey(),
      selected: true,
      text: p.text,
      topicKey: topic.key,
      country: p.country,
      branding: p.branding,
      brandingEdited: false,
      intent: p.intent,
      intentEdited: false,
      tags: [],
      models: [...result.allowedModels],
      source: p.source,
      sourceText: p.sourceText,
      sourceWeight: p.sourceWeight,
      original: { branding: p.branding, intent: p.intent },
    }
  })
  return { topics, rows }
}

/** Selected rows with text, as the batch endpoint's `prompts`. */
function toBatchItems(state: DraftState) {
  const topicOf = new Map(state.topics.map((t) => [t.key, t]))
  return state.rows
    .filter((r) => r.selected && r.text.trim() && topicOf.has(r.topicKey))
    .map((r) => {
      const t = topicOf.get(r.topicKey)!
      return {
        text: r.text.trim(),
        topic: t.id || t.name,
        country: r.country,
        ...(r.intent ? { intent: r.intent, intent_edited: r.intentEdited } : {}),
        ...(r.branding ? { branding: r.branding, branding_edited: r.brandingEdited } : {}),
        tags: r.tags,
        models: r.models,
      }
    })
}

const isSavable = (r: DraftRow) => r.selected && !!r.text.trim()

// State

/**
 * The composer's draft state. The owner keeps it (so a dialog footer or onboarding's own Continue
 * button can read the selection) and hands it to <PromptComposer drafts={...} />.
 */
export function usePromptDrafts(initial?: DraftState | (() => DraftState)) {
  const [state, setState] = useState<DraftState>(initial ?? { topics: [], rows: [] })
  // Any change by the person, so a regenerate can ask before throwing it away.
  const [touched, setTouched] = useState(false)
  // The row whose prompt cell should take focus next render (a row just added).
  const [focusKey, setFocusKey] = useState<string | null>(null)

  const update = useCallback((fn: (s: DraftState) => DraftState) => {
    setTouched(true)
    setState(fn)
  }, [])

  const reset = useCallback((next: DraftState) => {
    setState(next)
    setTouched(false)
    setFocusKey(null)
  }, [])

  const patchRow = useCallback((key: string, patch: Partial<DraftRow>) =>
    update((s) => ({ ...s, rows: s.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) })), [update])

  /** Inserts rows after `after` (or at the end) and focuses the last one. */
  const insertRows = useCallback((rows: DraftRow[], after?: string, focus = true) => {
    if (!rows.length) return
    update((s) => {
      const i = after ? s.rows.findIndex((r) => r.key === after) : -1
      const next = [...s.rows]
      next.splice(i >= 0 ? i + 1 : next.length, 0, ...rows)
      return { ...s, rows: next }
    })
    if (focus) setFocusKey(rows[rows.length - 1].key)
  }, [update])

  const removeRow = useCallback((key: string) =>
    update((s) => ({ ...s, rows: s.rows.filter((r) => r.key !== key) })), [update])

  const setSelected = useCallback((keys: string[] | 'all', on: boolean) =>
    update((s) => ({
      ...s,
      rows: s.rows.map((r) => (keys === 'all' || keys.includes(r.key) ? { ...r, selected: on } : r)),
    })), [update])

  /** Adds a topic, or returns the one that already has this name. */
  const addTopic = useCallback((name: string): string | null => {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 80)
    if (!clean) return null
    const found = state.topics.find((t) => norm(t.name) === norm(clean))
    if (found) return found.key
    const t: DraftTopic = { key: draftKey('t'), name: clean }
    update((s) => ({ ...s, topics: [...s.topics, t] }))
    return t.key
  }, [state.topics, update])

  const renameTopic = useCallback((key: string, name: string) => {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 80)
    if (!clean) return
    update((s) => ({ ...s, topics: s.topics.map((t) => (t.key === key && !t.id ? { ...t, name: clean } : t)) }))
  }, [update])

  /** Removes a new (unsaved) topic and its drafts. */
  const removeTopic = useCallback((key: string) =>
    update((s) => ({
      topics: s.topics.filter((t) => t.key !== key || !!t.id),
      rows: s.rows.filter((r) => r.topicKey !== key),
    })), [update])

  const counts = useMemo(() => {
    const byTopic = new Map<string, number>()
    for (const r of state.rows) if (r.text.trim()) byTopic.set(r.topicKey, (byTopic.get(r.topicKey) ?? 0) + 1)
    return byTopic
  }, [state.rows])

  const savable = useMemo(() => state.rows.filter(isSavable), [state.rows])

  return {
    ...state,
    touched,
    focusKey,
    setFocusKey,
    counts,
    savable,
    reset,
    patchRow,
    insertRows,
    removeRow,
    setSelected,
    addTopic,
    renameTopic,
    removeTopic,
  }
}

export type PromptDrafts = ReturnType<typeof usePromptDrafts>

// Plan and save

export type { PromptLimits }

/** The plan allowance, from the one shared ['prompt-limits', ws] query (writes invalidate it). */
export function usePromptLimits(workspaceId: string, enabled = true) {
  return useQuery({ ...promptLimitsQuery(workspaceId), enabled: enabled && !!workspaceId })
}

/** Room left on the plan, or null when unlimited or unknown. */
export const roomLeft = (limits?: PromptLimits | null) =>
  limits?.prompt_limit != null && limits.prompt_limit > 0 ? Math.max(0, limits.prompt_limit - limits.current_count) : null

export interface BatchResult {
  added: number
  /** reason: 'already tracked', 'over plan limit' or 'missing text or topic'. */
  skipped: { text: string; reason: string }[]
  promptIds: string[]
  /** Prompts left out because the plan had no room for them. */
  overLimit?: number
  /** The plan after this save, counted across every workspace in the organization. */
  limit?: { used: number; limit: number } | null
}

/** What a save left out, in a sentence each, for the toast. */
function skippedSummary(r: BatchResult) {
  const skipped = r.skipped ?? []
  const over = r.overLimit ?? skipped.filter((s) => s.reason === 'over plan limit').length
  const dupes = skipped.filter((s) => s.reason === 'already tracked').length
  const blank = skipped.filter((s) => s.reason === 'missing text or topic').length
  const cap = r.limit?.limit ? ` of ${r.limit.limit.toLocaleString()} prompts` : ''
  return [
    over > 0 && `${over.toLocaleString()} ${over === 1 ? "wasn't" : "weren't"} added because your plan's limit${cap} across workspaces is reached.`,
    dupes > 0 && `${dupes.toLocaleString()} ${dupes === 1 ? 'was' : 'were'} already tracked.`,
    blank > 0 && `${blank.toLocaleString()} had no text or topic.`,
  ].filter(Boolean).join(' ')
}

/** The one save for every way of adding prompts. Toasts, refreshes every prompt view, returns the result. */
export function useSaveDrafts(workspaceId: string) {
  const qc = useQueryClient()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (state: DraftState): Promise<BatchResult | null> => {
    const prompts = toBatchItems(state)
    if (!prompts.length) return null
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/ai-visibility/prompts/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace_id: workspaceId, prompts }),
      }).catch(() => { throw new Error('Could not reach Orchly. Check your connection and try again.') })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not add the prompts. Try again in a moment.')
      const r = json as BatchResult
      const note = skippedSummary(r)
      const over = (r.overLimit ?? 0) > 0
      if (r.added > 0) {
        const title = `Added ${plural(r.added, 'prompt')}`
        if (over) toast.warning(title, { description: note })
        else toast.success(title, note ? { description: note } : undefined)
      } else if (over) {
        toast.error('No prompts added', { description: note })
      } else {
        toast('Nothing added', { description: note || undefined })
      }
      qc.invalidateQueries({ queryKey: ['ai-prompts'] })
      qc.invalidateQueries({ queryKey: ['ai-topics'] })
      qc.invalidateQueries({ queryKey: ['prompt-tags', workspaceId] })
      qc.invalidateQueries({ queryKey: ['shopping-prompts'] })
      qc.invalidateQueries({ queryKey: ['prompt-limits'] })
      // The sidebar's Prompts ring reads the organization's subscription, outside React Query.
      refreshSubscriptionData()
      return r
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally {
      setSaving(false)
    }
  }

  return { save, saving, error, setError }
}

/** The workspace's default market. */
export const defaultMarketOf = (ws?: { primary_market?: string | null; primary_language?: string | null } | null): Market => ({
  country: (ws?.primary_market || 'US').toUpperCase(),
  language: (ws?.primary_language || 'en').toLowerCase(),
})
