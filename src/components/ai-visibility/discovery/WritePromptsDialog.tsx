'use client'

/**
 * "Write custom prompts": the PromptComposer over the workspace's own topics, starting with one empty row.
 * Enter adds the next row and pasting several lines makes one row each, so a list goes in fast.
 */

import React, { useEffect, useState } from 'react'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { BASE_PLATFORMS } from '@/lib/entitlements/platforms'
import { useTopics } from '@/hooks/useAIVisibilityData'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { COMPOSER_DIALOG_CLASS, ComposerStatus, PromptComposer, useGuardedClose } from './PromptComposer'
import {
  defaultMarketOf, emptyRow, plural, topicsFromExisting, usePromptDrafts, usePromptLimits, useSaveDrafts,
  type ExistingTopic,
} from './drafts'

export function WritePromptsDialog({ open, onOpenChange, onAdded, topicId }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded?: () => void
  /** The topic the page is showing, so the first row lands there. */
  topicId?: string | null
}) {
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspace)
  const workspaceId = currentWorkspace?.id ?? ''
  const market = defaultMarketOf(currentWorkspace)
  const { data: limits, isFetched: limitsFetched } = usePromptLimits(workspaceId, open)
  const { data: topicsData, isFetched: topicsFetched } = useTopics(open ? workspaceId : '')
  const existing = (topicsData?.data ?? []) as ExistingTopic[]
  const allowedModels = limits?.allowed_models ?? [...BASE_PLATFORMS]

  const drafts = usePromptDrafts()
  const { save, saving, error, setError } = useSaveDrafts(workspaceId)
  const [session, setSession] = useState<{ n: number; initialTopic: string } | null>(null)
  const ready = topicsFetched && limitsFetched

  // A fresh list on every open, once topics and the plan are known.
  useEffect(() => {
    if (!open) { setSession(null); return }
    if (!ready || session) return
    const topics = topicsFromExisting(existing)
    const first = topics.find((t) => t.id === topicId) ?? topics[0]
    const row = first ? emptyRow(first.key, { country: market.country, models: allowedModels }) : null
    drafts.reset({ topics, rows: row ? [row] : [] })
    if (row) drafts.setFocusKey(row.key)
    setError(null)
    setSession((s) => ({ n: (s?.n ?? 0) + 1, initialTopic: first?.key ?? 'all' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready])

  const count = drafts.savable.length
  const requestOpenChange = useGuardedClose(onOpenChange, { dirty: drafts.touched, busy: saving, count })

  const onSave = async () => {
    if (!(await save(drafts))) return
    onAdded?.()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(v) => void requestOpenChange(v)}>
      <DialogContent
        size="2xl"
        height="fill"
        className={COMPOSER_DIALOG_CLASS}
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => { if ((e.target as HTMLElement | null)?.closest?.('[data-inline-edit]')) e.preventDefault() }}
      >
        <DialogHeader>
          <DialogTitle>Write custom prompts</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex flex-col overflow-hidden">
          {session ? (
            <PromptComposer
              key={session.n}
              drafts={drafts}
              workspaceId={workspaceId}
              markets={[market]}
              allowedModels={allowedModels}
              initialTopic={session.initialTopic}
            />
          ) : (
            <div className="flex flex-col gap-2 pt-4" aria-busy>
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}
            </div>
          )}
        </DialogBody>
        <DialogFooter className="justify-between">
          <ComposerStatus drafts={drafts} limits={limits} error={error} />
          <div className="flex shrink-0 items-center gap-2.5">
            <Button variant="secondary" onClick={() => void requestOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void onSave()} loading={saving} disabled={!count}>
              {count ? `Add ${plural(count, 'prompt')}` : 'Add prompts'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
