'use client'

import React, { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Combobox } from '@/components/ui/combobox';
import { Badge } from '@/components/ui/badge'
import { OPTION_TONE } from '@/components/ui/option-color'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { usePromptTagFilter } from '@/stores/prompt-tag-filter-store'
import { usePromptTags } from '@/hooks/usePromptTags'
import { BRANDING_OPTIONS, INTENT_OPTIONS, labelName, type PromptLabelOption } from '@/components/ai-visibility/prompts/PromptLabels'
import { platformName, platformLogo } from '@/lib/platforms'
import { promptLimitsQuery } from '@/hooks/useAIVisibilityData'

/**
 * Topic + Platform multi-selectors for the AI-visibility headers. To avoid changing the
 * `selectedTopic: string` / `selectedPlatform: string` state threaded through every tab/hook/route,
 * the value stays a comma-joined string ('all' = nothing selected = no filter). The Tinybird pipes
 * accept the comma list via `IN {{Array(...)}}`.
 */

const PLATFORM_OPTIONS = ['chatgpt', 'gemini', 'perplexity', 'google-ai-mode', 'google-ai-overview', 'claude'].map((value) => ({ value, label: platformName(value), icon: platformLogo(value) }))

const toArr = (v?: string) => (!v || v === 'all' ? [] : v.split(',').filter(Boolean))
const toStr = (a: string[]) => (a.length ? a.join(',') : 'all')

// Filter triggers size to their label; the look (height, ring, active state) is the shared field.
const TRIGGER = 'w-auto min-w-30 max-w-70'

/**
 * A multi-select that commits after the ticking stops (250 ms) rather than on every box, so picking
 * three platforms is one refetch, not three. The checkboxes follow each tick at once; a pending pick
 * is committed if the filter unmounts first.
 */
function useCommitDelay(value: string[], commit: (v: string[]) => void, delay = 250): [string[], (v: string[]) => void] {
  const [draft, setDraft] = useState<string[] | null>(null)
  const pending = useRef<string[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const commitRef = useRef(commit)
  commitRef.current = commit
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    if (pending.current) commitRef.current(pending.current)
  }, [])
  const change = (v: string[]) => {
    setDraft(v)
    pending.current = v
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      pending.current = null
      commitRef.current(v)
      setDraft(null)
    }, delay)
  }
  return [draft ?? value, change]
}

export function TopicMultiSelect({ topics, value, onChange }: {
  topics: { id: string; name: string }[]
  value: string
  onChange: (v: string) => void
}) {
  const [shown, change] = useCommitDelay(toArr(value), (a) => onChange(toStr(a)))
  return (
    <Combobox multiple
      options={(topics || []).map((t) => ({ value: t.id, label: t.name }))}
      value={shown}
      onValueChange={change}
      placeholder="All Topics"
      active={shown.length > 0}
      className={TRIGGER}
    />
  )
}

/**
 * The platforms this workspace may filter by, resolved here rather than passed in.
 *
 * PlatformMultiSelect has fourteen call sites across these tabs, and threading an entitlement prop
 * through all of them would guarantee that the fifteenth forgets. One fetch, cached for the life of
 * the page, and every filter gets it for free.
 */
function useEntitledPlatforms(): string[] | null {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  // The shared ['prompt-limits', ws] query: one request for every filter, Settings and the dialogs.
  // A failed read leaves nothing locked: a filter that fails open beats one that hides your own data.
  const { data } = useQuery(promptLimitsQuery(workspaceId))
  return Array.isArray(data?.allowed_models) ? data.allowed_models : null
}

export function PlatformMultiSelect({ value, onChange }: {
  value: string
  onChange: (v: string) => void
}) {
  const entitled = useEntitledPlatforms()
  const slug = useWorkspaceStore((s) => s.currentWorkspace?.slug)
  const [shown, change] = useCommitDelay(toArr(value), (a) => onChange(toStr(a)))

  /*
   * Add-ons the workspace does not have are shown LOCKED, not removed.
   *
   * This is a filter over data rather than a choice of what to run, so the honest thing is to say
   * "this platform exists, you are not on it" instead of quietly omitting it: a dropdown of three
   * where the product has six reads as missing data, and the person cannot tell whether they have
   * no Claude coverage or Claude is simply absent from the list.
   *
   * Until the entitlement loads, nothing is locked: showing a filter as unavailable and then
   * enabling it a moment later is worse than a beat of delay.
   */
  const options = PLATFORM_OPTIONS.map((p) => ({
    ...p,
    locked: entitled ? !entitled.includes(p.value) : false,
    lockedReason: `${p.label} is an add-on. Add it from Billing to start tracking it.`,
  }))

  return (
    <Combobox multiple
      options={options}
      value={shown}
      onValueChange={change}
      onLockedClick={() => {
        if (slug) window.location.href = `/${slug}/settings?tab=billing`
      }}
      placeholder="All Platforms"
      active={shown.length > 0}
      className={TRIGGER}
    />
  )
}

/**
 * Tags filter. Unlike Topic and Platform it owns its state: the selection lives in the shared
 * prompt-tag store, and the data hooks read it from there, so no call site threads a value through.
 * Several tags match prompts wearing ANY of them. Hidden when the workspace has no tags.
 */
export function TagMultiSelect({ workspaceId }: { workspaceId?: string | null }) {
  const currentId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const wsId = workspaceId || currentId
  const { data: tags } = usePromptTags(wsId)
  const { tagIds, setTagIds } = usePromptTagFilter(wsId)
  const [shownIds, change] = useCommitDelay(tagIds, (ids) => setTagIds(ids))

  // A deleted tag leaves the selection, so the filter never narrows by something you cannot see.
  useEffect(() => {
    if (!tags) return
    const known = new Set(tags.map((t) => t.id))
    const kept = tagIds.filter((id) => known.has(id))
    if (kept.length !== tagIds.length) setTagIds(kept)
  }, [tags, tagIds]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!tags?.length) return null

  const byId = new Map(tags.map((t) => [t.id, t]))
  const value = shownIds.filter((id) => byId.has(id))

  return (
    <Combobox multiple
      options={tags.map((t) => ({
        value: t.id,
        label: t.name,
        content: <Badge tone={OPTION_TONE[t.color] ?? 'gray'} className="min-w-0">{t.name}</Badge>,
      }))}
      value={value}
      onValueChange={change}
      renderValue={(sel) => (sel.length === 1 ? byId.get(sel[0])?.name ?? '1 tag' : `${sel.length} tags`)}
      placeholder="All tags"
      searchPlaceholder="Search tags"
      emptyMessage="No tags"
      active={value.length > 0}
      className={TRIGGER}
    />
  )
}

/** Shared by the Branding and Intent filters: a fixed option list read from and written to the prompt scope store. */
function LabelMultiSelect({ options, value, onValueChange, renderValue, placeholder, noun }: {
  options: PromptLabelOption[]
  value: string[]
  onValueChange: (v: string[]) => void
  renderValue: (sel: string[]) => React.ReactNode
  placeholder: string
  noun: string
}) {
  const [shown, change] = useCommitDelay(value, onValueChange)
  const known = shown.filter((v) => options.some((o) => o.value === v))
  return (
    <Combobox multiple
      options={options.map((o) => ({ value: o.value, label: o.label, icon: <o.icon /> }))}
      value={known}
      onValueChange={change}
      renderValue={renderValue}
      placeholder={placeholder}
      searchPlaceholder={`Search ${noun}`}
      emptyMessage={`No ${noun}`}
      active={known.length > 0}
      className={TRIGGER}
    />
  )
}

/** Branding filter (Branded / Non-branded). Owns its state in the shared prompt scope store. */
export function BrandingMultiSelect({ workspaceId }: { workspaceId?: string | null }) {
  const currentId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const { branding, setBranding } = usePromptTagFilter(workspaceId || currentId)
  return (
    <LabelMultiSelect
      options={BRANDING_OPTIONS}
      value={branding}
      onValueChange={setBranding}
      renderValue={(sel) => (sel.length > 1 ? 'Any branding' : labelName('branding', sel[0]) ?? 'All branding')}
      placeholder="All branding"
      noun="branding"
    />
  )
}

/** Intent filter (Informational / Commercial / Transactional). Owns its state in the shared prompt scope store. */
export function IntentMultiSelect({ workspaceId }: { workspaceId?: string | null }) {
  const currentId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const { intent, setIntent } = usePromptTagFilter(workspaceId || currentId)
  return (
    <LabelMultiSelect
      options={INTENT_OPTIONS}
      value={intent}
      onValueChange={setIntent}
      renderValue={(sel) => (sel.length > 1 ? `${sel.length} intents` : labelName('intent', sel[0]) ?? 'All intents')}
      placeholder="All intents"
      noun="intents"
    />
  )
}
