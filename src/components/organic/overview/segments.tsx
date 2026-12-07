'use client'

/*
 * The organic segments (brand terms, topic clusters, content groups): reading them, saving them, and
 * the dialogs the dashboard cards create them from, so a card that is empty because nothing is
 * defined can fix that in place instead of sending you to Settings.
 */
import React, { useCallback, useState } from 'react'
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/components/ui/toast'
import { useSampleMode } from '@/lib/edition/sample'
import { gscSettingsQuery } from '../gsc/useGscData'
import { useNotGated } from '../shared/queries'

interface Cluster { id: string; name: string; keywords: string[] }
type RuleOp = 'contains' | 'equals' | 'not_contains'
export interface Rule { op: RuleOp; value: string }
interface Group { id: string; name: string; match: 'all' | 'any'; rules: Rule[] }
export interface OrganicSettings { branded: { id: string; term: string }[]; clusters: Cluster[]; groups: Group[]; brandedSuggestions: string[] }

const RULE_OP_LABEL: Record<RuleOp, string> = { contains: 'contains', equals: 'equals', not_contains: "doesn't contain" }

export function useOrganicSettings(workspaceSlug: string) {
  const sampleMode = useSampleMode()
  const q = gscSettingsQuery(workspaceSlug, sampleMode)
  // The dashboard's overview answers this too; wait for it rather than asking twice.
  const notGated = useNotGated(q.queryKey)
  return useQuery<OrganicSettings>({ ...q, enabled: notGated && !!workspaceSlug, staleTime: 60_000 })
}

/**
 * Saves one change and refreshes everything built from the definitions: the group tables and any
 * numbers filtered by a segment. Resolves true when it saved.
 */
function useSaveOrganicSetting(workspaceSlug: string) {
  const sampleMode = useSampleMode()
  const qc = useQueryClient()
  return useCallback(async (body: Record<string, unknown>): Promise<boolean> => {
    if (sampleMode) { toast('Sample data', { description: 'Changes are not saved while sample data is shown.' }); return false }
    const res = await fetch(`/api/organic/gsc/settings?workspace=${encodeURIComponent(workspaceSlug)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!res.ok) {
      const msg = await res.json().then((j) => j.error as string).catch(() => null)
      toast.error('Could not save', { description: msg ?? 'Try again in a moment.' })
      return false
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['gsc-settings', workspaceSlug] }),
      ...['gsc-group', 'ga-group', 'combined-group', 'gsc-dimension', 'organic-overview', 'brand-split'].map((k) => qc.invalidateQueries({ queryKey: [k, workspaceSlug] })),
      ...['organic-kpis', 'organic-timeseries'].map((k) => qc.invalidateQueries({ queryKey: [k, 'gsc', workspaceSlug] })),
    ])
    return true
  }, [workspaceSlug, sampleMode, qc])
}

const splitList = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean)

// Topic cluster

type DialogProps<I> = { open: boolean; onOpenChange: (o: boolean) => void; workspaceSlug: string; initial?: I }

/* Each dialog's form mounts with the dialog, so it starts from `initial` without syncing state in an effect. */
export function ClusterDialog(props: DialogProps<{ name: string; keywords: string[] }>) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <ClusterForm {...props} />}
    </Dialog>
  )
}

function ClusterForm({ onOpenChange, workspaceSlug, initial }: DialogProps<{ name: string; keywords: string[] }>) {
  const save = useSaveOrganicSetting(workspaceSlug)
  const [name, setName] = useState(initial?.name ?? '')
  const [keywords, setKeywords] = useState(initial?.keywords.join(', ') ?? '')
  const [busy, setBusy] = useState(false)
  const valid = name.trim() && splitList(keywords).length > 0
  const submit = async () => {
    if (!valid) return
    setBusy(true)
    const ok = await save({ type: 'cluster', op: 'create', name: name.trim(), keywords: splitList(keywords) })
    setBusy(false)
    if (ok) { toast.success(`Created "${name.trim()}"`); onOpenChange(false) }
  }
  return (
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>New topic cluster</DialogTitle>
          <DialogDescription>A keyword joins the cluster when it contains any of these words. Its clicks, impressions and position are then added up as one topic.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Amazon fees" />
          <Input value={keywords} onChange={(e) => setKeywords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void submit() }} placeholder="fba fees, seller fees, referral fee" />
          <p className="text-xs text-muted-foreground">Separate words with commas. Matching ignores case.</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!valid} loading={busy} onClick={submit}>Create cluster</Button>
        </DialogFooter>
      </DialogContent>
  )
}

// Content group

export function GroupDialog(props: DialogProps<{ name: string; rules: Rule[] }>) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <GroupForm {...props} />}
    </Dialog>
  )
}

function GroupForm({ onOpenChange, workspaceSlug, initial }: DialogProps<{ name: string; rules: Rule[] }>) {
  const save = useSaveOrganicSetting(workspaceSlug)
  const [name, setName] = useState(initial?.name ?? '')
  const [match, setMatch] = useState<'all' | 'any'>('any')
  const [rules, setRules] = useState<Rule[]>(initial?.rules.length ? initial.rules : [{ op: 'contains', value: '' }])
  const [busy, setBusy] = useState(false)
  const clean = rules.filter((r) => r.value.trim())
  const valid = name.trim() && clean.length > 0
  const submit = async () => {
    if (!valid) return
    setBusy(true)
    const ok = await save({ type: 'group', op: 'create', name: name.trim(), match, rules: clean.map((r) => ({ ...r, value: r.value.trim() })) })
    setBusy(false)
    if (ok) { toast.success(`Created "${name.trim()}"`); onOpenChange(false) }
  }
  const setRule = (i: number, patch: Partial<Rule>) => setRules((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>New content group</DialogTitle>
          <DialogDescription>Pages join the group by their path, so a rule like contains /blog/ gathers every post. Compare sections of the site as one number each.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Blog" />
          <div className="flex items-center gap-2 text-sm text-foreground-secondary">
            A page joins when it matches
            <Select value={match} onValueChange={(v) => setMatch(v as 'all' | 'any')}>
              <SelectTrigger size="sm" className="w-22"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="any">any</SelectItem><SelectItem value="all">all</SelectItem></SelectContent>
            </Select>
            of these rules
          </div>
          {rules.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select value={r.op} onValueChange={(v) => setRule(i, { op: v as RuleOp })}>
                <SelectTrigger className="w-40 shrink-0"><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(RULE_OP_LABEL) as RuleOp[]).map((o) => <SelectItem key={o} value={o}>{RULE_OP_LABEL[o]}</SelectItem>)}</SelectContent>
              </Select>
              <Input value={r.value} onChange={(e) => setRule(i, { value: e.target.value })} placeholder="/blog/" />
              <Button variant="ghost" size="icon-sm" aria-label="Remove rule" disabled={rules.length === 1} onClick={() => setRules((rs) => rs.filter((_, j) => j !== i))}><XMarkIcon /></Button>
            </div>
          ))}
          <Button variant="dashed" size="sm" className="self-start" onClick={() => setRules((rs) => [...rs, { op: 'contains', value: '' }])}><PlusIcon /> Add rule</Button>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!valid} loading={busy} onClick={submit}>Create group</Button>
        </DialogFooter>
      </DialogContent>
  )
}

// Brand terms

export function BrandTermsDialog({ open, onOpenChange, workspaceSlug }: { open: boolean; onOpenChange: (o: boolean) => void; workspaceSlug: string }) {
  const { data } = useOrganicSettings(workspaceSlug)
  const save = useSaveOrganicSetting(workspaceSlug)
  const [term, setTerm] = useState('')
  const add = async (t: string) => { if (t.trim() && (await save({ type: 'branded', op: 'create', term: t.trim() }))) setTerm('') }
  const suggestions = (data?.brandedSuggestions ?? []).filter((s) => !data?.branded.some((b) => b.term.toLowerCase() === s.toLowerCase()))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Brand terms</DialogTitle>
          <DialogDescription>Searches that contain any of these are branded: people who already know you. Add your name, its misspellings and your product names.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {(data?.branded.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-2">
              {data!.branded.map((b) => <Badge key={b.id} size="lg" onRemove={() => void save({ type: 'branded', op: 'delete', id: b.id })}>{b.term}</Badge>)}
            </div>
          )}
          {suggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Suggested:</span>
              {suggestions.map((s) => <Button key={s} variant="dashed" size="xs" onClick={() => void add(s)}><PlusIcon /> {s}</Button>)}
            </div>
          )}
          <div className="flex gap-2">
            <Input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void add(term) }} placeholder="Add a term" />
            <Button disabled={!term.trim()} onClick={() => void add(term)}>Add</Button>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
