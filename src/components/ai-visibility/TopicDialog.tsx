'use client'

/**
 * Create / rename a topic.
 *
 * Lifted out of AIVisibilitySettings so the topic rail can offer "Add" wherever it appears. Owning
 * the request here rather than in each page means one place decides the endpoint, the toast and the
 * validation, and the Prompts page does not grow a second copy of them.
 */

import React, { useEffect, useState } from 'react'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogBody,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/toast'
import { errorMessage } from '@/lib/errors'

export interface TopicDialogTopic {
  id: string
  name: string
}

export function TopicDialog({
  open, onOpenChange, workspaceId, topic, onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId?: string | null
  /** Present when renaming; omit to create. */
  topic?: TopicDialogTopic | null
  onSaved?: () => void
}) {
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)

  // Reset on open so a previous edit never leaks into the next create.
  useEffect(() => { if (open) setName(topic?.name ?? '') }, [open, topic])

  const save = async () => {
    if (!workspaceId) {
      toast.error('No workspace selected')
      return
    }
    if (!name.trim()) {
      toast.error('Please enter a topic name')
      return
    }

    setSaving(true)
    try {
      const res = await fetch(
        topic ? `/api/ai-visibility/topics/${topic.id}` : '/api/ai-visibility/topics',
        {
          method: topic ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace_id: workspaceId, name: name.trim() }),
        },
      )
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || 'Request failed')
      toast(topic ? 'Topic updated' : 'Topic created')
      onOpenChange(false)
      onSaved?.()
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save the topic'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{topic ? 'Edit Topic' : 'Create Topic'}</DialogTitle>
          <DialogDescription>
            Use this to organize prompts for the markets you&apos;re tracking
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-2">
            <Label htmlFor="topic-name">Topic Name</Label>
            <Input
              id="topic-name"
              autoFocus
              placeholder="e.g., Product Marketing, Customer Support, SEO Tools"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save() }}
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {topic ? 'Save Changes' : 'Create Topic'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
