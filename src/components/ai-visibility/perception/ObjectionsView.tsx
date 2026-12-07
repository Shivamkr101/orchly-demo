'use client'

import React, { useMemo } from 'react'
import { AdjustmentsHorizontalIcon, ShieldExclamationIcon } from '@heroicons/react/24/outline'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { AgentNote } from '@/components/ui/agent-note'
import { EmptyState } from '@/components/ui/empty-state'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { SENTIMENT_COLORS } from '@/lib/theme/palette'
import type { GroupStat, OverviewData } from './use-perception'
import { BarRow, BrandMark, PlatformMarks, ago, pct } from './parts'
import type { EvidenceTarget } from './EvidenceDrawer'

/*
 * Objections: the reasons AI gives a buyer NOT to pick the brand, clustered by meaning. Each is
 * sorted by what it calls for, because the three need different people:
 *   false    a fact in Brand Brain contradicts it: misinformation, fix the pages behind it
 *   true     a fact supports it: a real limitation, product feedback rather than content
 *   open     no fact covers it: answer it with content
 */

type Truth = 'false' | 'true' | null
type Row = GroupStat & { share: number; truth: Truth }

const truthOf = (g: GroupStat): Truth =>
  g.contradicted > 0 && g.contradicted >= g.supported ? 'false' : g.supported > 0 ? 'true' : null

export function ObjectionsView({ data, onOpen, onManage }: { data: OverviewData; onOpen: (t: EvidenceTarget) => void; onManage: () => void }) {
  const brand = data.brand!
  const total = data.objections[0]?.totalAnswers ?? 0
  const rows = useMemo<Row[]>(() => data.objections.map((g) => ({ ...g, share: pct(g.answers, total), truth: truthOf(g) })), [data, total])
  const open = (r: Row) => onOpen({
    kind: 'objection', groupId: r.groupId, label: r.label, truth: r.truth,
    context: { share: r.share, score: r.prominence, platforms: r.platforms },
  })

  if (!rows.length) {
    return (
      <EmptyState
        variant="section"
        icon={ShieldExclamationIcon}
        title="No objections found"
        description={`Once this week's perception prompts have run, the reasons AI gives not to choose ${brand.name} show up here.`}
      />
    )
  }

  const max = Math.max(1, ...rows.map((r) => r.prominence))
  const misinformation = rows.filter((r) => r.truth === 'false').slice(0, 2)
  const gaps = rows.filter((r) => r.truth === null).slice(0, 2)
  const real = rows.filter((r) => r.truth === 'true').slice(0, 2)

  const benchmark = data.tone
    .map((t) => ({ t, b: data.brands.find((b) => b.id === t.brandId) }))
    .filter((x) => x.b && x.t.answers > 0)
    .sort((a, b) => pct(a.t.negativeAnswers, a.t.answers) - pct(b.t.negativeAnswers, b.t.answers))

  const columns: ColumnDef<Row, unknown>[] = [
    {
      id: 'label', accessorKey: 'label', header: 'Objection', size: 300, meta: { label: 'Objection' },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate">{row.original.label}</span>
          {row.original.phrasings > 1 && <Badge size="sm">{row.original.phrasings}</Badge>}
        </div>
      ),
    },
    {
      id: 'prominence', accessorKey: 'prominence', header: 'Score', size: 90,
      meta: { align: 'right', label: 'Score', info: { body: 'How often and how early AI raises it. 100 means it is the first objection in every answer.', formula: 'Average over answers of 100 for first, minus 10 per later position, 0 when absent' } },
      cell: ({ row }) => <span className="tabular-nums">{Math.round(row.original.prominence)}</span>,
    },
    {
      id: 'share', accessorKey: 'share', header: 'Answers', size: 100,
      meta: { align: 'right', label: 'Answers', info: `Share of answers about ${brand.name} that raise it.` },
      cell: ({ row }) => <span className="tabular-nums">{row.original.share}%</span>,
    },
    {
      id: 'truth', accessorKey: 'truth', header: 'Your facts say', size: 150, enableSorting: false,
      meta: { label: 'Your facts say', info: 'Checked against your Brand Brain facts. False means AI is wrong; true means it is a real limitation.' },
      cell: ({ row }) => row.original.truth === 'false'
        ? <Badge tone="red">It is false</Badge>
        : row.original.truth === 'true' ? <Badge tone="gray">It is true</Badge> : <span className="text-muted-foreground">Not covered</span>,
    },
    {
      id: 'platforms', header: 'Platforms', size: 120, enableSorting: false, meta: { label: 'Platforms' },
      cell: ({ row }) => <PlatformMarks platforms={row.original.platforms} />,
    },
    {
      id: 'lastSeen', accessorKey: 'lastSeen', header: 'Last seen', size: 120, meta: { align: 'right', label: 'Last seen' },
      cell: ({ row }) => <span className="text-muted-foreground">{ago(row.original.lastSeen)}</span>,
    },
  ]

  return (
    <div className="flex flex-col gap-section">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader actions={<Button variant="secondary" size="sm" onClick={onManage}><AdjustmentsHorizontalIcon />Manage</Button>}>
            <CardTitle info={<InfoTip title="Objection score" formula="Average over answers of 100 for first, minus 10 per later position, 0 when absent">How often and how early AI raises each reason not to choose {brand.name}.</InfoTip>}>
              Why AI says no to {brand.name}
            </CardTitle>
            <CardDescription>Scored by how often and how early AI raises each one</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {rows.slice(0, 10).map((r) => (
              <BarRow
                key={r.groupId}
                label={r.label}
                value={r.prominence}
                max={max}
                display={Math.round(r.prominence)}
                trailing={<>
                  {r.phrasings > 1 && <Badge size="sm">{r.phrasings}</Badge>}
                  {r.truth === 'false' && <Badge tone="red" size="sm">False</Badge>}
                  {r.truth === 'true' && <Badge size="sm">True</Badge>}
                </>}
                onClick={() => open(r)}
              />
            ))}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6 xl:col-span-2">
          <AgentNote label="sorted these for you">
            <div className="flex flex-col gap-4 text-sm">
              <Bucket title="Misinformation" hint="Your facts say otherwise. Fix the pages behind them." rows={misinformation} onOpen={open} tone="red" />
              <Bucket title="Answer with content" hint="Nothing on record covers these. A page that answers them gives AI a better quote." rows={gaps} onOpen={open} />
              <Bucket title="Real limitations" hint="True, so product feedback rather than content." rows={real} onOpen={open} />
            </div>
          </AgentNote>

          <Card>
            <CardHeader>
              <CardTitle info="Share of perception answers about each brand that say something negative about it.">Negative answers, by brand</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {benchmark.slice(0, 6).map(({ t, b }) => {
                const p = pct(t.negativeAnswers, t.answers)
                return (
                  <div key={t.brandId} className="flex items-center gap-2 text-sm">
                    <BrandMark brand={b!} />
                    <span className={b!.isOwn ? 'min-w-0 flex-1 truncate font-medium' : 'min-w-0 flex-1 truncate'}>{b!.name}</span>
                    <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full" style={{ width: `${p}%`, background: SENTIMENT_COLORS.negative }} />
                    </span>
                    <span className="w-10 text-right tabular-nums">{p}%</span>
                  </div>
                )
              })}
              {!benchmark.length && <p className="text-sm text-muted-foreground">No competitor answers yet.</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(r) => r.groupId}
        onRowClick={open}
        initialSort={{ colId: 'prominence', dir: 'desc' }}
        pagination="client"
        pageSize={15}
        pinFirstColumn
        toolbar={(
          <div className="flex flex-col">
            <span className="text-sm font-medium text-foreground">All objections</span>
            <span className="text-xs text-muted-foreground">Every reason AI gives not to choose {brand.name}, how prominent it is, and whether your facts back it up</span>
          </div>
        )}
        empty={{ title: 'No objections in this period' }}
      />
    </div>
  )
}

function Bucket({ title, hint, rows, onOpen, tone }: { title: string; hint: string; rows: Row[]; onOpen: (r: Row) => void; tone?: 'red' }) {
  if (!rows.length) return null
  return (
    <div>
      <p className="font-medium text-foreground">{title}</p>
      <p className="mb-1.5 text-xs text-muted-foreground">{hint}</p>
      <div className="flex flex-wrap gap-1.5">
        {rows.map((r) => (
          <button key={r.groupId} type="button" onClick={() => onOpen(r)} className="cursor-pointer">
            <Badge tone={tone ?? 'gray'} size="lg">{r.label}</Badge>
          </button>
        ))}
      </div>
    </div>
  )
}
