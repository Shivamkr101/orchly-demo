'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { CheckBadgeIcon } from '@heroicons/react/24/outline'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { MetricChart } from '@/components/ui/charts/metric-chart'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { SENTIMENT_COLORS } from '@/lib/theme/palette'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useDebounce } from 'use-debounce'
import { type ClaimRow, type FactRow, type PerceptionFilters, usePerceptionFacts } from './use-perception'
import { PlatformMarks, VerdictBadge, ago, pct } from './parts'
import type { EvidenceTarget } from './EvidenceDrawer'

/*
 * Fact check: every checkable claim AI made about the brand in its perception answers, judged
 * against the workspace's Brand Brain facts. Contradicted claims first, because each one is a
 * concrete wrong statement with the pages that spread it.
 */

type View = 'contradicted' | 'facts' | 'all'

export function FactCheckView({ filters, onOpen }: { filters: PerceptionFilters; onOpen: (t: EvidenceTarget) => void }) {
  const ws = useWorkspaceStore((s) => s.currentWorkspace)
  const [view, setView] = useState<View>('contradicted')
  const [search, setSearch] = useState('')
  const [q] = useDebounce(search, 300)
  const { data, isLoading } = usePerceptionFacts(filters, { verdict: view === 'contradicted' ? 'contradicted' : undefined, search: q || undefined })

  const factText = useMemo(() => new Map((data?.facts ?? []).map((f) => [f.id, f.content])), [data])
  const openClaim = (c: ClaimRow) => onOpen({
    kind: 'claim', claimKey: c.claimKey, label: c.claimText, verdict: c.verdict, factId: c.factId, factText: c.factId ? factText.get(c.factId) ?? null : null,
    context: { platforms: c.platforms, answers: c.answers },
  })

  if (isLoading && !data) return <div className="flex flex-col gap-section"><Skeleton className="h-28" /><Skeleton className="h-64" /><Skeleton className="h-96" /></div>
  if (!data?.own) return <EmptyState variant="section" icon={CheckBadgeIcon} title="Set your brand first" description="Fact check needs your own brand in AI Visibility settings." />

  const t = data.totals ?? { claims: 0, supported: 0, contradicted: 0, answers: 0, contradictedClaims: 0 }
  const judged = t.supported + t.contradicted
  const accuracy = judged ? pct(t.supported, judged) : null
  const checking = data.facts.filter((f) => f.checking)
  const silent = checking.filter((f) => f.answers === 0)

  const weeks = data.weeks.map((w) => {
    const j = w.supported + w.contradicted
    return { date: w.week, accuracy: j ? Math.round((w.supported / j) * 100) : null, contradicted: w.contradicted, claims: w.claims }
  })

  if (!checking.length) {
    return (
      <EmptyState
        variant="section"
        icon={CheckBadgeIcon}
        title="Add facts to check against"
        description="Fact check compares what AI says with the company and product facts in Brand Brain. Add a few, or let Brand Brain draft them from your website."
        action={ws?.slug ? <Button asChild><Link href={`/${ws.slug}/brand-brain/company`}>Open Brand Brain</Link></Button> : undefined}
      />
    )
  }

  const claimColumns: ColumnDef<ClaimRow, unknown>[] = [
    {
      id: 'claimText', accessorKey: 'claimText', header: 'What AI claims', size: 360, meta: { label: 'Claim', wrap: true },
      cell: ({ row }) => <span className="line-clamp-2 whitespace-normal">{row.original.claimText}</span>,
    },
    {
      id: 'fact', header: 'Your fact', size: 320, enableSorting: false, meta: { label: 'Your fact', wrap: true },
      cell: ({ row }) => {
        const f = row.original.factId ? factText.get(row.original.factId) : null
        return f
          ? <span className="line-clamp-2 whitespace-normal border-l-2 pl-2 text-foreground-secondary" style={{ borderColor: row.original.verdict === 'contradicted' ? SENTIMENT_COLORS.negative : SENTIMENT_COLORS.positive }}>{f}</span>
          : <span className="text-muted-foreground">No fact covers it</span>
      },
    },
    { id: 'verdict', accessorKey: 'verdict', header: 'Verdict', size: 150, meta: { label: 'Verdict' }, cell: ({ row }) => <VerdictBadge verdict={row.original.verdict} /> },
    { id: 'platforms', header: 'Platforms', size: 110, enableSorting: false, meta: { label: 'Platforms' }, cell: ({ row }) => <PlatformMarks platforms={row.original.platforms} /> },
    { id: 'answers', accessorKey: 'answers', header: 'Answers', size: 100, meta: { align: 'right', label: 'Answers' }, cell: ({ row }) => <span className="tabular-nums">{row.original.answers}</span> },
    { id: 'lastSeen', accessorKey: 'lastSeen', header: 'Last seen', size: 110, meta: { align: 'right', label: 'Last seen' }, cell: ({ row }) => <span className="text-muted-foreground">{ago(row.original.lastSeen)}</span> },
  ]

  const factColumns: ColumnDef<FactRow, unknown>[] = [
    {
      id: 'content', accessorKey: 'content', header: 'Fact', size: 460, meta: { label: 'Fact', wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-start gap-2">
          <span className="line-clamp-2 whitespace-normal">{row.original.content}</span>
          {!row.original.checking && <Badge size="sm">Not checked</Badge>}
        </div>
      ),
    },
    {
      id: 'contradicted', accessorKey: 'contradicted', header: 'Contradicted', size: 120, meta: { align: 'right', label: 'Contradicted' },
      cell: ({ row }) => row.original.contradicted ? <Badge tone="red">{row.original.contradicted}</Badge> : <span className="text-muted-foreground">0</span>,
    },
    { id: 'supported', accessorKey: 'supported', header: 'Supported', size: 110, meta: { align: 'right', label: 'Supported' }, cell: ({ row }) => <span className="tabular-nums">{row.original.supported}</span> },
    {
      id: 'answers', accessorKey: 'answers', header: 'Comes up in', size: 130, meta: { align: 'right', label: 'Comes up in', info: 'Answers that made a claim this fact confirms or contradicts. Zero means AI never brings it up.' },
      cell: ({ row }) => row.original.answers ? <span className="tabular-nums">{row.original.answers} answers</span> : <Badge tone="amber">Never</Badge>,
    },
    { id: 'lastSeen', accessorKey: 'lastSeen', header: 'Last seen', size: 110, meta: { align: 'right', label: 'Last seen' }, cell: ({ row }) => <span className="text-muted-foreground">{row.original.lastSeen ? ago(row.original.lastSeen) : '-'}</span> },
  ]

  return (
    <div className="flex flex-col gap-section">
      <MetricChart
        metrics={[
          {
            key: 'accuracy', label: 'Accuracy', value: accuracy == null ? '-' : `${accuracy}%`, format: 'percent', axis: 'pct', color: SENTIMENT_COLORS.positive,
            info: <InfoTip title="Accuracy" formula="Supported claims / (Supported + Contradicted)">Of the claims AI made about {data.own.name} that a Brand Brain fact covers, the share it got right.</InfoTip>,
          },
          {
            key: 'contradicted', label: 'Contradicted', value: t.contradictedClaims, axis: 'count', color: SENTIMENT_COLORS.negative,
            info: 'Distinct wrong claims: statements a Brand Brain fact contradicts.',
          },
          {
            key: 'claims', label: 'Claims checked', value: t.claims, axis: 'count',
            info: `Checkable claims AI made about ${data.own.name}, in ${t.answers} answers.`,
          },
          {
            key: 'silent', label: 'Facts never mentioned', value: `${silent.length} of ${checking.length}`, axis: 'count',
            info: 'Facts AI never confirmed or contradicted in this period: selling points it does not bring up.',
          },
        ]}
        data={weeks}
        xFormat={(d) => { try { return format(parseISO(d), 'MMM d') } catch { return d } }}
        axes={[{ id: 'pct', domain: [0, 100], format: 'percent' }, { id: 'count', allowDecimals: false }]}
        defaultSelected={['accuracy', 'contradicted']}
        chartTypes={false}
        height="sm"
        empty="Accuracy appears after the first weekly run"
      />

      {(() => {
        const viewSwitch = (
          <SegmentedControl<View>
            value={view}
            onChange={setView}
            options={[
              { value: 'contradicted', label: 'Contradicted', count: t.contradictedClaims },
              { value: 'facts', label: 'By fact', count: checking.length },
              { value: 'all', label: 'All claims' },
            ]}
          />
        )
        return view === 'facts' ? (
          <DataTable
            key="facts"
            columns={factColumns}
            rows={data.facts}
            getRowId={(r) => r.id}
            initialSort={{ colId: 'contradicted', dir: 'desc' }}
            pagination="client"
            pageSize={20}
            toolbar={viewSwitch}
            searchable
            searchAlign="right"
            searchPlaceholder="Search facts"
            empty={{ title: 'No facts' }}
          />
        ) : (
          <DataTable
            key="claims"
            columns={claimColumns}
            rows={data.claims}
            getRowId={(r) => r.claimKey}
            onRowClick={openClaim}
            pagination="client"
            pageSize={20}
            loading={isLoading}
            toolbar={viewSwitch}
            searchable
            searchAlign="right"
            searchPlaceholder="Search claims"
            onSearchChange={setSearch}
            empty={view === 'contradicted'
              ? { title: 'Nothing contradicted', description: `AI got every claim about ${data.own.name} right in this period, or made none your facts cover.` }
              : { title: 'No claims in this period', filtered: !!q }}
          />
        )
      })()}
    </div>
  )
}
