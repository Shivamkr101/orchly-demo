'use client'
import { ArrowPathIcon, CheckIcon } from '@heroicons/react/24/outline'

/**
 * The live side of prompt discovery: `streamDiscovery` reads the route's NDJSON stream (POST
 * /api/ai-visibility/discovery with `stream: true`) and <DiscoveryAnalysis> shows it as a checklist of
 * stages with the lines the engine reported. Shared by the Discover dialog and onboarding. A plain
 * JSON answer still works: the checklist then advances by elapsed time until the result lands.
 */

import React, { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import type { DiscoveryProgress, DiscoveryResult, DiscoveryStage } from '@/lib/prompt-discovery/types'
import { errorText } from '@/lib/http'

type StreamLine =
  | ({ type: 'progress' } & DiscoveryProgress)
  | { type: 'result'; result: DiscoveryResult }
  | { type: 'error'; error: string }

const OFFLINE = 'Could not reach Orchly. Check your connection and try again.'
const STOPPED = 'The run stopped before it finished. Try again.'

/** Runs discovery with progress. Resolves with the result; rejects with a message fit to show. */
export async function streamDiscovery(
  body: Record<string, unknown>,
  onProgress: (p: DiscoveryProgress) => void,
  signal?: AbortSignal,
): Promise<DiscoveryResult> {
  const res = await fetch('/api/ai-visibility/discovery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  }).catch(() => { throw new Error(signal?.aborted ? 'aborted' : OFFLINE) })

  const type = res.headers.get('content-type') || ''
  if (!res.ok || !type.includes('ndjson') || !res.body) {
    const json = await res.json().catch(() => null)
    if (!res.ok || !json) throw new Error(errorText(json) ?? 'Something went wrong. Try again in a moment.')
    return json as DiscoveryResult
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const handle = (raw: string): DiscoveryResult | null => {
    const line = raw.trim()
    if (!line) return null
    let msg: StreamLine
    try { msg = JSON.parse(line) } catch { return null }
    if (msg.type === 'progress') { onProgress(msg); return null }
    if (msg.type === 'error') throw new Error(msg.error || 'Something went wrong. Try again in a moment.')
    if (msg.type === 'result') return msg.result
    return null
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const l of lines) {
        const r = handle(l)
        if (r) return r
      }
      if (done) {
        const r = handle(buffer)
        if (r) return r
        throw new Error(STOPPED)
      }
    }
  } catch (e) {
    if (signal?.aborted) throw new Error('aborted')
    throw e instanceof Error && e.message ? e : new Error(STOPPED)
  } finally {
    reader.releaseLock?.()
  }
}

/** Progress state for one run: the events so far, and a way to start over. */
export function useDiscoveryProgress() {
  const [events, setEvents] = useState<DiscoveryProgress[]>([])
  return {
    events,
    push: (p: DiscoveryProgress) => setEvents((e) => [...e, p]),
    clear: () => setEvents([]),
  }
}

export interface StageDef { id: DiscoveryStage; label: string; at: number }

/** Stages of a prompts run. `at` is only for a route that does not stream: seconds before it shows. */
const PROMPT_STAGES: StageDef[] = [
  { id: 'context', label: 'Reading your brand', at: 0 },
  { id: 'sources', label: 'Checking your data', at: 3 },
  { id: 'topics', label: 'Choosing topics', at: 6 },
  { id: 'research', label: 'Finding real questions', at: 9 },
  { id: 'writing', label: 'Writing prompts', at: 15 },
  { id: 'checking', label: 'Checking the mix', at: 24 },
]

/** Stages of a topics-only run. */
export const TOPIC_STAGES: StageDef[] = [
  { id: 'context', label: 'Reading your brand', at: 0 },
  { id: 'sources', label: 'Checking your data', at: 3 },
  { id: 'topics', label: 'Choosing topics', at: 7 },
]

const MAX_LINES = 4

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** 12s, then 1:05. */
const clock = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)

/** A progress line with its numbers set in medium weight, so "Found 396 searches" reads at a glance. */
function Line({ text, numberClass }: { text: string; numberClass?: string }) {
  const parts = text.split(/(\d[\d,.]*\d|\d)/)
  return (
    <>
      {parts.map((part, i) => (i % 2 ? <span key={i} className={cn('font-medium tabular-nums', numberClass)}>{part}</span> : part))}
    </>
  )
}

/** The marker for a stage: a green tick when done, a turning green ring while running, a hollow circle ahead. */
function StageMarker({ state }: { state: 'done' | 'now' | 'todo' }) {
  if (state === 'done') {
    return (
      <span className="tone-green flex size-5 items-center justify-center rounded-full bg-tone text-tone-fg motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-300">
        <CheckIcon className="size-3" strokeWidth={2.75} />
      </span>
    )
  }
  if (state === 'now') {
    return (
      <span className="tone-green relative flex size-5 items-center justify-center rounded-full bg-background">
        <span aria-hidden className="absolute inset-0 rounded-full border-[1.5px] border-tone-ring border-t-tone-solid motion-safe:animate-spin motion-reduce:border-tone-solid" />
        <span className="size-1.5 rounded-full bg-tone-solid" />
      </span>
    )
  }
  return <span className="size-5 rounded-full bg-background inset-ring-[1.5px] inset-ring-border-strong" />
}

export function DiscoveryAnalysis({
  title, note, stages = PROMPT_STAGES, events, error, onRetry, className, compact = false,
}: {
  title: string
  note?: string
  stages?: StageDef[]
  events: DiscoveryProgress[]
  /** Shown in place of the checklist, with Retry. */
  error?: string | null
  onRetry?: () => void
  className?: string
  /** One line: the stage in progress and the latest thing it reported, for beside a loading list. */
  compact?: boolean
}) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (error) return
    const started = Date.now()
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(t)
  }, [error])

  const { current, lines } = useMemo(() => {
    const index = (s: DiscoveryStage) => stages.findIndex((d) => d.id === s)
    const byStage = new Map<DiscoveryStage, string[]>()
    let cur = 0
    for (const e of events) {
      const i = index(e.stage)
      // A stage we do not list (or 'done') files its line under the stage in progress.
      const at = i >= 0 ? i : cur
      if (i > cur) cur = i
      const id = stages[Math.min(at, stages.length - 1)].id
      const said = byStage.get(id) ?? []
      const label = stages.find((d) => d.id === id)?.label ?? ''
      // A line that only repeats the stage's own name, or the line before it, adds nothing.
      if (e.message && !same(e.message, label) && !(said.length && same(said[said.length - 1], e.message))) {
        byStage.set(id, [...said, e.message])
      }
    }
    // No stream: pace the list by time, and never claim the last stage is done.
    if (!events.length) cur = stages.reduce((idx, s, i) => (elapsed >= s.at ? i : idx), 0)
    return { current: cur, lines: byStage }
  }, [events, stages, elapsed])

  if (error) {
    return (
      <div className={cn('flex flex-col items-start gap-3 py-10', className)}>
        <p className="heading-section">That did not work</p>
        <p className="max-w-md text-sm text-foreground-secondary">{error}</p>
        {onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            <ArrowPathIcon />
            Try again
          </Button>
        )}
      </div>
    )
  }

  if (compact) {
    const stage = stages[Math.min(current, stages.length - 1)]
    const latest = (lines.get(stage.id) ?? []).at(-1)
    return (
      <div className={cn('flex min-w-0 items-center gap-2 text-sm', className)} aria-busy aria-live="polite">
        <Spinner className="shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-foreground">{stage.label}</span>
        {latest && (
          <span
            key={latest}
            className="min-w-0 truncate text-foreground-secondary motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300"
          >
            {latest}
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{elapsed}s</span>
      </div>
    )
  }

  return (
    <div className={cn('flex w-full max-w-md flex-col gap-8 py-10', className)} aria-busy aria-live="polite">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="heading-section">{title}</p>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        <span className="shrink-0 pt-1 text-xs tabular-nums text-muted-foreground">{clock(elapsed)}</span>
      </div>

      <ol className="flex flex-col">
        {stages.map((s, i) => {
          const state = i < current ? 'done' : i === current ? 'now' : 'todo'
          const said = lines.get(s.id) ?? []
          const shown = state === 'todo' ? [] : said.slice(-MAX_LINES)
          const last = i === stages.length - 1
          // The live line shimmers while its stage runs; before the stage has said anything, its name does.
          const shimmerTitle = state === 'now' && shown.length === 0
          return (
            <li key={s.id} className={cn('relative flex gap-3', !last && 'pb-5')}>
              {!last && <span aria-hidden className="absolute top-6.5 bottom-1.5 left-2.5 w-px -translate-x-1/2 bg-border" />}
              <span className="relative z-10 flex size-5 shrink-0 items-center justify-center">
                <StageMarker state={state} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1 pt-px">
                <span
                  className={cn(
                    'text-sm leading-5 transition-colors duration-300',
                    state === 'done' && 'text-foreground',
                    state === 'now' && 'font-medium text-foreground',
                    state === 'todo' && 'text-muted-foreground',
                    shimmerTitle && 'animate-agent-shimmer',
                  )}
                >
                  {s.label}
                </span>
                {shown.length > 0 && (
                  <ul className="flex flex-col gap-0.5">
                    {shown.map((m, j) => {
                      const live = state === 'now' && j === shown.length - 1
                      return (
                        <li
                          key={`${said.length - shown.length + j}-${m}`}
                          className={cn(
                            'text-xs leading-4.5 text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-0.5 motion-safe:duration-500',
                            live && 'animate-agent-shimmer',
                          )}
                        >
                          <Line text={m} numberClass={live ? undefined : 'text-foreground-secondary'} />
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
