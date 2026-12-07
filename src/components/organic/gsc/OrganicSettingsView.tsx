'use client'
import { XMarkIcon, PlusIcon } from '@heroicons/react/24/outline'

import React, { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { gscSettingsQuery } from './useGscData'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { PageBody } from '@/components/ui/page'
import { useSampleMode } from '@/lib/edition/sample'
import { InfoTip } from '@/components/ui/info-tip'
import { toast } from '@/components/ui/toast'

// types
interface Branded { id: string; term: string }
interface Cluster { id: string; name: string; keywords: string[] }
type RuleOp = 'contains' | 'equals' | 'not_contains'
interface Rule { op: RuleOp; value: string }
interface Group { id: string; name: string; match: 'all' | 'any'; rules: Rule[] }
interface SettingsData { branded: Branded[]; clusters: Cluster[]; groups: Group[]; brandedSuggestions: string[] }

const OP_LABEL: Record<RuleOp, string> = { contains: 'contains', equals: 'equals', not_contains: "doesn't contain" }

/** A saved term, with a remove cross when it can be removed. */
const Chip: React.FC<{ children: React.ReactNode; onRemove?: () => void }> = ({ children, onRemove }) => (
  <Badge size="lg" onRemove={onRemove}>
    {children}
  </Badge>
)

/** A saved cluster or group: its details, and a remove button. */
const SavedRow: React.FC<{ children: React.ReactNode; onRemove: () => void }> = ({ children, onRemove }) => (
  <li className="flex items-start justify-between gap-3 py-3">
    <div className="min-w-0">{children}</div>
    <Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={onRemove}><XMarkIcon /></Button>
  </li>
)

/**
 * `desc` says what the setting is; `info` says where it shows up and what changes once you set it,
 * which is the part that decides whether it's worth filling in at all.
 */
const SectionCard: React.FC<{ title: string; desc: string; info: string; children: React.ReactNode }> = ({ title, desc, info, children }) => (
  <Card>
    <CardHeader>
      <CardTitle info={info}>{title}</CardTitle>
      <CardDescription>{desc}</CardDescription>
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
)

export function OrganicSettingsView() {
  const workspaceSlug = useParams().workspaceSlug as string
  const sampleMode = useSampleMode()
  const qc = useQueryClient()
  const { data, isLoading: loading, error } = useQuery<SettingsData>({
    ...gscSettingsQuery(workspaceSlug, sampleMode),
    enabled: !!workspaceSlug,
  })
  const err = error ? (error as Error).message : null

  const mutate = useCallback(async (body: Record<string, unknown>) => {
    if (sampleMode) return // sample answers: changes aren't persisted
    const res = await fetch(`/api/organic/gsc/settings?workspace=${workspaceSlug}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => null)
    if (!res?.ok) {
      const d = await res?.json().catch(() => null)
      toast.error('Could not save the change', { description: d?.error || 'Check your connection and try again.' })
      return
    }
    // The group tables and any segment-filtered numbers are built from these definitions.
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['gsc-settings', workspaceSlug] }),
      ...['gsc-group', 'ga-group', 'combined-group', 'gsc-dimension', 'organic-overview'].map((k) => qc.invalidateQueries({ queryKey: [k, workspaceSlug] })),
      ...['organic-kpis', 'organic-timeseries'].map((k) => qc.invalidateQueries({ queryKey: [k, 'gsc', workspaceSlug] })),
    ])
  }, [workspaceSlug, sampleMode, qc])

  // Local form state
  const [brandTerm, setBrandTerm] = useState('')
  const [clusterName, setClusterName] = useState('')
  const [clusterKw, setClusterKw] = useState('')
  const [showGroupForm, setShowGroupForm] = useState(false)
  const [gName, setGName] = useState('')
  const [gMatch, setGMatch] = useState<'all' | 'any'>('all')
  const [gRules, setGRules] = useState<Rule[]>([{ op: 'contains', value: '' }])

  if (err) return <PageBody><p className="tone-red text-sm text-tone-fg">{err}</p></PageBody>
  /* No data and no error means the settings have not arrived yet (the query waits for the
     workspace), so the page shows its shape rather than blanking. */
  if (loading || !data) return (
    <PageBody className="mx-auto w-full max-w-3xl">
      {[0, 1, 2].map((i) => <Skeleton key={i} className="h-44" />)}
    </PageBody>
  )

  return (
    <PageBody className="mx-auto w-full max-w-3xl">
      {/* Branded Keywords */}
      <SectionCard
        title="Branded Keywords"
        desc="Terms unique to your brand. Used to split branded vs non-branded traffic. Matched as case-insensitive substrings."
        info="Powers the Branded / Non-branded filter on the Organic dashboard. Branded searches are people who already know you, so leaving them mixed in makes your SEO work look better than it is. Include your name, common misspellings and your product names."
      >
        <div className="mb-3 flex flex-wrap gap-2">
          {data.branded.map((b) => <Chip key={b.id} onRemove={() => mutate({ type: 'branded', op: 'delete', id: b.id })}>{b.term}</Chip>)}
          {data.branded.length === 0 && (
            <EmptyState
              variant="section"
              height="fit"
              art="tag"
              title="No branded keywords yet"
              className="w-full"
            />
          )}
        </div>
        {data.brandedSuggestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              Suggested:
              <InfoTip>Guessed from your domain and the queries Search Console already reports. Click one to add it; nothing is added until you do.</InfoTip>
            </span>
            {data.brandedSuggestions.map((s) => (
              <Button key={s} variant="dashed" size="xs" onClick={() => mutate({ type: 'branded', op: 'create', term: s })}>
                <PlusIcon /> {s}
              </Button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <Input value={brandTerm} onChange={(e) => setBrandTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && brandTerm.trim()) { mutate({ type: 'branded', op: 'create', term: brandTerm }); setBrandTerm('') } }} placeholder="Enter a keyword" className="max-w-xs" />
          <Button disabled={!brandTerm.trim()} onClick={() => { mutate({ type: 'branded', op: 'create', term: brandTerm }); setBrandTerm('') }}>Add</Button>
        </div>
      </SectionCard>

      {/* Topic Clusters */}
      <SectionCard
        title="Topic Clusters"
        desc="Group important keywords to track a topic. A query joins a cluster if it contains any of its keywords (comma-separated)."
        info="Fills the Topic Cluster table on the Organic dashboard, where clicks, impressions, CTR and position are summed per cluster. Individual keywords are too noisy to judge a topic by; a cluster tells you whether the subject is gaining ground. A keyword can sit in more than one cluster."
      >
        {data.clusters.length === 0 ? (
          <EmptyState
            variant="section"
            height="fit"
            art="layers"
            title="No topic clusters yet"
            className="mb-4"
          />
        ) : (
          <ul className="mb-4 divide-y divide-border border-y border-border">
            {data.clusters.map((c) => (
              <SavedRow key={c.id} onRemove={() => mutate({ type: 'cluster', op: 'delete', id: c.id })}>
                <div className="mb-1.5 text-sm font-medium text-foreground">{c.name}</div>
                <div className="flex flex-wrap gap-1.5">{c.keywords.map((k) => <Chip key={k}>{k}</Chip>)}</div>
              </SavedRow>
            ))}
          </ul>
        )}
        <div className="flex flex-col sm:flex-row gap-2">
          <Input value={clusterName} onChange={(e) => setClusterName(e.target.value)} placeholder="Cluster name" className="sm:max-w-45" />
          <Input value={clusterKw} onChange={(e) => setClusterKw(e.target.value)} placeholder="keywords, comma, separated" className="flex-1" />
          <Button disabled={!clusterName.trim() || !clusterKw.trim()} onClick={() => {
            mutate({ type: 'cluster', op: 'create', name: clusterName, keywords: clusterKw.split(',').map((s) => s.trim()).filter(Boolean) })
            setClusterName(''); setClusterKw('')
          }}>Add</Button>
        </div>
      </SectionCard>

      {/* Content Groups */}
      <SectionCard
        title="Content Groups"
        desc="Group related pages by URL rules to analyze them together. Combine rules with all (AND) or any (OR)."
        info="Fills the Content Group tables on the Organic dashboard and the Indexing sections view, for both Search Console and Google Analytics. Rules run against the page path, so a rule like contains /blog/ groups every post. Use them to compare blog against docs against product pages."
      >
        {data.groups.length === 0 ? (
          <EmptyState
            variant="section"
            height="fit"
            art="folder"
            title="No content groups yet"
            className="mb-4"
          />
        ) : (
          <ul className="mb-4 divide-y divide-border border-y border-border">
            {data.groups.map((g) => (
              <SavedRow key={g.id} onRemove={() => mutate({ type: 'group', op: 'delete', id: g.id })}>
                <div className="text-sm font-medium text-foreground">{g.name} <span className="text-xs font-normal text-muted-foreground">· match {g.match}</span></div>
                <div className="mt-0.5 text-xs text-muted-foreground">{g.rules.map((r, i) => <span key={i}>{i > 0 && <> {g.match === 'all' ? 'and' : 'or'} </>}{OP_LABEL[r.op]}: <span className="font-medium text-foreground-secondary">{r.value}</span></span>)}</div>
              </SavedRow>
            ))}
          </ul>
        )}

        {showGroupForm ? (
          <div className="space-y-3">
            <div className="flex gap-2 items-center">
              <Input value={gName} onChange={(e) => setGName(e.target.value)} placeholder="Group name" className="max-w-50" />
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                match
                <InfoTip>all: a page must satisfy every condition below. any: one is enough. Use all to narrow (blog posts from 2026), any to gather several unrelated paths into one group.</InfoTip>
              </span>
              <Select value={gMatch} onValueChange={(v) => setGMatch(v as 'all' | 'any')}>
                <SelectTrigger className="w-22.5"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">all</SelectItem><SelectItem value="any">any</SelectItem></SelectContent>
              </Select>
            </div>
            {gRules.map((r, i) => (
              <div key={i} className="flex gap-2 items-center">
                <Select value={r.op} onValueChange={(v) => setGRules((rs) => rs.map((x, idx) => idx === i ? { ...x, op: v as RuleOp } : x))}>
                  <SelectTrigger className="w-37.5"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(OP_LABEL) as RuleOp[]).map((o) => <SelectItem key={o} value={o}>{OP_LABEL[o]}</SelectItem>)}</SelectContent>
                </Select>
                <Input value={r.value} onChange={(e) => setGRules((rs) => rs.map((x, idx) => idx === i ? { ...x, value: e.target.value } : x))} placeholder="value (e.g. blog)" className="flex-1" />
                {gRules.length > 1 && <Button variant="ghost" size="icon-sm" aria-label="Remove condition" onClick={() => setGRules((rs) => rs.filter((_, idx) => idx !== i))}><XMarkIcon /></Button>}
              </div>
            ))}
            <Button variant="ghost" size="xs" onClick={() => setGRules((rs) => [...rs, { op: 'contains', value: '' }])}><PlusIcon /> Add condition</Button>
            <div className="flex gap-2 pt-1">
              <Button size="sm" disabled={!gName.trim() || !gRules.some((r) => r.value.trim())} onClick={() => {
                mutate({ type: 'group', op: 'create', name: gName, match: gMatch, rules: gRules.filter((r) => r.value.trim()) })
                setShowGroupForm(false); setGName(''); setGMatch('all'); setGRules([{ op: 'contains', value: '' }])
              }}>Save</Button>
              <Button variant="secondary" size="sm" onClick={() => setShowGroupForm(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => setShowGroupForm(true)}><PlusIcon /> New group</Button>
        )}
      </SectionCard>
    </PageBody>
  )
}
