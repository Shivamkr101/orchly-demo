'use client'

import React, { useMemo, useState } from 'react'
import { ArrowPathIcon, ChatBubbleLeftRightIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { Badge } from '@/components/ui/badge'
import { RunGlyph } from '@/components/ui/run-glyph'
import { EmptyState } from '@/components/ui/empty-state'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { toast } from '@/components/ui/toast'
import { platformName } from '@/lib/platforms'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { type PerceptionPromptRow, postJson, useInvalidatePerception, usePerceptionPrompts } from './use-perception'
import { PROMPT_TYPE_META, PromptTypeBadge, ago } from './parts'

/*
 * The weekly perception prompt set, in AI Visibility settings › Topics & Prompts. Generated for the
 * workspace, editable like any prompt, and free: none of it counts toward the prompt limit.
 */

const API = '/api/ai-visibility/perception'
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
type PromptType = PerceptionPromptRow['type']

export function PerceptionPromptsView() {
  const ws = useWorkspaceStore((s) => s.currentWorkspace)
  const { data, isLoading, refetch } = usePerceptionPrompts(ws?.id)
  const invalidate = useInvalidatePerception()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<PerceptionPromptRow | 'new' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const prompts = data?.prompts ?? []
  const settings = data?.settings
  const enabled = prompts.filter((p) => p.enabled).length

  async function act(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key)
    try {
      await fn()
      await refetch()
      invalidate()
      toast.success(done)
    } catch (e) {
      toast.error('Could not save', { description: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  const runNow = () => act('run', () => postJson(`${API}/run`, { workspace_id: ws!.id }), 'Run started. Answers arrive over the next hour.')
  const regenerate = async () => {
    if (!(await confirm({ title: 'Rewrite the automatic prompts?', description: 'They are generated again from your brand, competitors and Brand Brain facts. Prompts you added or edited stay.', action: 'Rewrite' }))) return
    act('regen', () => postJson(`${API}/prompts/regenerate`, { workspace_id: ws!.id }), 'Prompts rewritten')
  }
  const toggle = (p: PerceptionPromptRow, on: boolean) =>
    act(p.id, () => postJson(`${API}/prompts/${p.id}`, { workspace_id: ws!.id, enabled: on }, 'PATCH'), on ? 'Switched on' : 'Switched off')
  const remove = async (p: PerceptionPromptRow) => {
    if (!(await confirm({ title: 'Delete this prompt?', description: p.text, action: 'Delete' }))) return
    act(p.id, () => fetch(`${API}/prompts/${p.id}?workspace_id=${ws!.id}`, { method: 'DELETE' }).then((r) => { if (!r.ok) throw new Error('Delete failed') }), 'Deleted')
  }

  const columns = useMemo<ColumnDef<PerceptionPromptRow, unknown>[]>(() => [
    {
      id: 'text', accessorKey: 'text', header: 'Prompt', size: 460, meta: { label: 'Prompt', wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className={row.original.enabled ? 'line-clamp-2 whitespace-normal' : 'line-clamp-2 whitespace-normal text-muted-foreground'}>{row.original.text}</span>
          {row.original.origin === 'user' && <Badge size="sm">Yours</Badge>}
        </div>
      ),
    },
    { id: 'type', accessorKey: 'type', header: 'Type', size: 130, meta: { label: 'Type' }, cell: ({ row }) => <PromptTypeBadge type={row.original.type} /> },
    {
      id: 'about', header: 'About', size: 200, enableSorting: false, meta: { label: 'About' },
      cell: ({ row }) => {
        const p = row.original
        const label = p.type === 'best_for' ? p.group_label : p.type === 'head_to_head' ? `${p.subject_name} vs ${p.rival_name}` : p.subject_name
        return <span className="truncate text-foreground-secondary">{label ?? '-'}</span>
      },
    },
    {
      id: 'statements', accessorFn: (r) => r.stats?.statements ?? 0, header: 'Findings', size: 110,
      meta: { align: 'right', label: 'Findings', info: 'Attributes, objections and claims found in its answers over the last five weeks.' },
      cell: ({ row }) => <span className="tabular-nums">{row.original.stats?.statements ?? 0}</span>,
    },
    {
      id: 'contradicted', accessorFn: (r) => r.stats?.contradicted ?? 0, header: 'Wrong claims', size: 120,
      meta: { align: 'right', label: 'Wrong claims', info: 'Claims in its answers that your Brand Brain facts contradict.' },
      cell: ({ row }) => row.original.stats?.contradicted ? <Badge tone="red">{row.original.stats.contradicted}</Badge> : <span className="text-muted-foreground">0</span>,
    },
    {
      id: 'lastRun', accessorFn: (r) => r.last_run_at ?? '', header: 'Last run', size: 120, meta: { align: 'right', label: 'Last run' },
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.last_run_at ? ago(row.original.last_run_at) : 'Not yet'}</span>,
    },
    {
      id: 'enabled', accessorKey: 'enabled', header: 'On', size: 70, meta: { align: 'right', label: 'On' },
      cell: ({ row }) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Switch checked={row.original.enabled} disabled={busy === row.original.id} onCheckedChange={(v) => toggle(row.original, v)} />
        </span>
      ),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [busy])

  const platforms = (settings?.platforms?.length ? settings.platforms : []) as string[]

  return (
    <div className="flex flex-col gap-3">
      {!isLoading && !prompts.length ? (
        <EmptyState
          variant="section"
          icon={ChatBubbleLeftRightIcon}
          title="No perception prompts yet"
          description="We write a small weekly set from your brand, competitors and Brand Brain facts. Free, and outside your prompt limit."
          action={<Button variant="ai" onClick={runNow} loading={busy === 'run'}><RunGlyph />Set up perception</Button>}
        />
      ) : (
        <DataTable
          columns={columns}
          rows={prompts}
          loading={isLoading}
          getRowId={(r) => r.id}
          onRowClick={(r) => setEditing(r)}
          pagination="client"
          pageSize={50}
          searchable
          searchPlaceholder="Search prompts"
          toolbar={<span className="text-sm text-muted-foreground">{enabled} on · every {DAYS[settings?.scan_day ?? 0]} · {platforms.length ? platforms.map(platformName).join(', ') : 'default platforms'}</span>}
          toolbarRight={<>
            <Button variant="secondary" size="sm" onClick={regenerate} loading={busy === 'regen'} disabled={!prompts.length}><ArrowPathIcon />Regenerate</Button>
            <Button variant="secondary" size="sm" onClick={runNow} loading={busy === 'run'}><RunGlyph />Run now</Button>
            <Button size="sm" onClick={() => setEditing('new')}><PlusIcon />Add prompt</Button>
          </>}
        />
      )}

      {ws?.id && editing && (
        <PromptDialog
          workspaceId={ws.id}
          prompt={editing === 'new' ? null : editing}
          brands={data?.brands ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => { refetch(); invalidate() }}
          onDelete={editing === 'new' ? undefined : () => { const p = editing; setEditing(null); remove(p) }}
        />
      )}
    </div>
  )
}

function PromptDialog({
  workspaceId, prompt, brands, onClose, onSaved, onDelete,
}: {
  workspaceId: string
  prompt: PerceptionPromptRow | null
  brands: { id: string; name: string; isOwn: boolean }[]
  onClose: () => void
  onSaved: () => void
  onDelete?: () => void
}) {
  const own = brands.find((b) => b.isOwn)
  const [type, setType] = useState<PromptType>(prompt?.type ?? 'evaluate')
  const [text, setText] = useState(prompt?.text ?? '')
  const [subject, setSubject] = useState(prompt?.subject_brand_id ?? own?.id ?? '')
  const [rival, setRival] = useState(prompt?.rival_brand_id ?? '')
  const [attribute, setAttribute] = useState('')
  const [saving, setSaving] = useState(false)
  const editing = !!prompt

  async function save() {
    setSaving(true)
    try {
      if (editing) await postJson(`${API}/prompts/${prompt!.id}`, { workspace_id: workspaceId, text }, 'PATCH')
      else await postJson(`${API}/prompts`, { workspace_id: workspaceId, type, text, subject_brand_id: subject || null, rival_brand_id: rival || null, attribute })
      toast.success(editing ? 'Prompt saved' : 'Prompt added', { description: 'It runs with the next weekly set.' })
      onSaved()
      onClose()
    } catch (e) {
      toast.error('Could not save', { description: (e as Error).message })
    } finally {
      setSaving(false)
    }
  }

  const valid = text.trim().length >= 8 && (editing || (type !== 'head_to_head' || (subject && rival)) && (type !== 'best_for' || attribute.trim()))

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit prompt' : 'Add a perception prompt'}</DialogTitle>
          <DialogDescription>{PROMPT_TYPE_META[type].hint}.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {!editing && (
            <Field label="Type" htmlFor="perception-prompt-type">
              <Select value={type} onValueChange={(v) => setType(v as PromptType)}>
                <SelectTrigger id="perception-prompt-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(PROMPT_TYPE_META) as PromptType[]).map((k) => <SelectItem key={k} value={k}>{PROMPT_TYPE_META[k].label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
          {!editing && type !== 'best_for' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={type === 'head_to_head' ? 'Brand' : 'About'} htmlFor="perception-prompt-subject">
                <Select value={subject} onValueChange={setSubject}>
                  <SelectTrigger id="perception-prompt-subject"><SelectValue placeholder="Brand" /></SelectTrigger>
                  <SelectContent>{brands.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}{b.isOwn ? ' (you)' : ''}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {type === 'head_to_head' && (
                <Field label="Against" htmlFor="perception-prompt-rival">
                  <Select value={rival} onValueChange={setRival}>
                    <SelectTrigger id="perception-prompt-rival"><SelectValue placeholder="Competitor" /></SelectTrigger>
                    <SelectContent>{brands.filter((b) => b.id !== subject).map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              )}
            </div>
          )}
          {!editing && type === 'best_for' && (
            <Field label="Quality it measures" htmlFor="perception-prompt-attribute" hint="Shown in Attributes, in the who-AI-names-first grid.">
              <Input id="perception-prompt-attribute" value={attribute} onChange={(e) => setAttribute(e.target.value)} placeholder="e.g. ease of setup" />
            </Field>
          )}
          <Field label="Prompt" htmlFor="perception-prompt-text" hint={type === 'best_for' ? 'Do not name any brand: the point is who AI names on its own.' : undefined}>
            <Textarea id="perception-prompt-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write it the way a buyer would ask" />
          </Field>
        </DialogBody>
        <DialogFooter>
          {onDelete && <Button variant="destructive-ghost" className="mr-auto" onClick={onDelete}><TrashIcon />Delete</Button>}
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!valid}>{editing ? 'Save' : 'Add prompt'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
