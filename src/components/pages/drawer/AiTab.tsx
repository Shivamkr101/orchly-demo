'use client'

import * as React from 'react'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { Delta } from '@/components/ui/delta'
import { logoHeader } from '@/components/organic/shared/tableCells'
import { platformLogo, platformName } from '@/lib/platforms'
import type { PageBot, PageCitation, PageDetail } from '@/lib/pages/detail'
import { ago, n0, pct } from './format'

const ORCHLY_LOGO = '/Orchly-icon.svg'

const BOT_KIND: Record<PageBot['kind'], string> = { ai_citation: 'AI citation', ai_agent: 'AI agent', ai_indexing: 'AI indexing', ai_training: 'AI training', ai_referral: 'Person from AI' }

/** The prompts and platforms that cite the page, and the AI bots that read it. */
export function AiTab({ data }: { data: PageDetail }) {
  const citeCols = React.useMemo<ColumnDef<PageCitation, unknown>[]>(() => [
    { id: 'prompt', accessorFn: (r) => r.prompt ?? '', header: 'Prompt', size: 420, meta: { label: 'Prompt', wrap: true }, cell: ({ row }) => <span>{row.original.prompt ?? <span className="text-muted-foreground">A prompt no longer tracked</span>}</span> },
    { id: 'citations', accessorFn: (r) => r.citations, header: 'Citations', size: 110, sortDescFirst: true, meta: { align: 'right' }, cell: ({ row }) => <span className="tabular-nums">{row.original.citations}</span> },
    { id: 'platforms', accessorFn: (r) => r.platforms.length, header: 'Platforms', size: 200, meta: { label: 'Platforms' }, cell: ({ row }) => <PlatformIcons platforms={row.original.platforms} /> },
    { id: 'avg', accessorFn: (r) => r.avgPosition ?? 99, header: 'Avg. position', size: 120, meta: { align: 'right', info: 'Where the page sat among the sources the answer cited.' }, cell: ({ row }) => <span className="tabular-nums">{row.original.avgPosition?.toFixed(1) ?? '–'}</span> },
    { id: 'last', accessorFn: (r) => r.lastCited, header: 'Last cited', size: 130, meta: { align: 'right' }, cell: ({ row }) => <span className="text-foreground-secondary">{ago(row.original.lastCited)}</span> },
  ], [])
  const botCols = React.useMemo<ColumnDef<PageBot, unknown>[]>(() => [
    { id: 'agent', accessorFn: (r) => r.agent, header: 'Visitor', size: 240, cell: ({ row }) => <span>{row.original.agent}</span> },
    { id: 'kind', accessorFn: (r) => r.kind, header: 'Kind', size: 150, cell: ({ row }) => <span className="text-foreground-secondary">{BOT_KIND[row.original.kind]}</span> },
    { id: 'platform', accessorFn: (r) => r.platform, header: 'Platform', size: 160, cell: ({ row }) => <span className="inline-flex items-center gap-1.5"><img src={platformLogo(row.original.platform)} alt="" className="size-4 shrink-0 rounded-sm object-contain" />{platformName(row.original.platform)}</span> },
    {
      id: 'hits', accessorFn: (r) => r.hits, header: 'Visits', size: 130, sortDescFirst: true, meta: { align: 'right' },
      cell: ({ row }) => <span className="inline-flex items-baseline gap-1.5 tabular-nums">{n0(row.original.hits)}<Delta value={pct(row.original.hits, row.original.hitsPrev)} decimals={0} suffix="%" /></span>,
    },
    { id: 'last', accessorFn: (r) => r.lastSeen, header: 'Last seen', size: 130, meta: { align: 'right' }, cell: ({ row }) => <span className="text-foreground-secondary">{ago(row.original.lastSeen)}</span> },
  ], [])
  return (
    <>
      <section className="flex flex-col gap-2">
        <h3 className="heading-group">{logoHeader('Prompts citing this page', ORCHLY_LOGO)()}</h3>
        <DataTable<PageCitation>
          columns={citeCols} rows={data.citations} getRowId={(r) => r.promptId}
          pagination="client" pageSize={10} initialSort={{ colId: 'citations', dir: 'desc' }}
          enableHideColumns={false} enableReorder={false}
          empty={{ title: 'Not cited in this period', description: 'No AI answer to your tracked prompts cited this page.' }}
        />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="heading-group">AI crawlers and referrals</h3>
        <DataTable<PageBot>
          columns={botCols} rows={data.bots} getRowId={(r) => `${r.agent}-${r.platform}-${r.kind}`}
          pagination="client" pageSize={10} initialSort={{ colId: 'hits', dir: 'desc' }}
          enableHideColumns={false} enableReorder={false}
          empty={{ title: 'No AI visits in this period', description: 'Install the AI traffic tracker to see which AI bots read this page.' }}
        />
      </section>
    </>
  )
}

function PlatformIcons({ platforms }: { platforms: string[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {platforms.map((p) => (
        <img key={p} src={platformLogo(p)} alt={platformName(p)} title={platformName(p)} className="size-4.5 shrink-0 rounded-sm object-contain" />
      ))}
    </span>
  )
}
