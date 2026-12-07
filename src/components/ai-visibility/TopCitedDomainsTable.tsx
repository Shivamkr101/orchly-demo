'use client'
/**
 * Top Cited Domains, on the shared DataTable. Search and the column controls are off: this is a
 * top-ten summary, and "View All" leads to the Citations page where both exist. The card frame and
 * that button belong to the Overview layout rather than to the table.
 */

import React, { useMemo } from 'react'
import { useParams } from 'next/navigation'
import { goToTab } from './tab-loaders'
import Image from 'next/image'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { DataTable, type ColumnDef } from '@/components/ui/data-table'
import { cn } from '@/lib/utils'
import { InfoTip } from '@/components/ui/info-tip'
import { getFaviconUrl } from '@/lib/favicon'

interface CitationData {
  domain: string
  sourceType: string
  citationCount: number
  avgPosition: number | null
  isOwnDomain: boolean
  totalAnswers?: number
  totalPages?: number | null
  usedPercentage?: number
}

interface DomainRow extends CitationData {
  answerPercentage: number
}

interface TopCitedDomainsTableProps {
  data: CitationData[]
  /** True while the Overview analytics query is in flight, so rows skeleton rather than read empty. */
  loading?: boolean
}

export function TopCitedDomainsTable({ data, loading }: TopCitedDomainsTableProps) {
  const workspaceSlug = useParams().workspaceSlug as string

  // The API sends usedPercentage; the fallback covers older payloads that only carried the counts.
  const rows = useMemo<DomainRow[]>(() => data.map((domain) => ({
    ...domain,
    answerPercentage: domain.usedPercentage
      ?? (domain.totalAnswers && domain.citationCount
        ? Math.round((domain.citationCount / domain.totalAnswers) * 100)
        : 0),
  })), [data])

  const columns = useMemo<ColumnDef<DomainRow, unknown>[]>(() => [
    {
      id: 'domain',
      accessorKey: 'domain',
      header: 'Domain',
      size: 300,
      meta: {
        label: 'Domain',
        info: 'A website AI answers linked to. Your own domain is highlighted, so you can see where you sit among the sources the models trust.',
      },
      cell: ({ row }) => (
        <div className="flex w-full min-w-0 items-center gap-2 overflow-hidden">
          <Image
            src={getFaviconUrl(row.original.domain)}
            alt=""
            width={16}
            height={16}
            className="shrink-0 rounded-sm"
            unoptimized
          />
          <a
            href={`https://${row.original.domain}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={cn('truncate text-sm hover:underline', row.original.isOwnDomain ? 'text-interactive' : 'text-foreground')}
            title={row.original.domain}
          >
            {row.original.domain}
          </a>
          {row.original.isOwnDomain && (
            <Badge tone="blue" variant="solid" size="sm">You</Badge>
          )}
        </div>
      ),
    },
    {
      id: 'answerPercentage',
      accessorKey: 'answerPercentage',
      header: '% Used',
      size: 120,
      meta: {
        align: 'right',
        label: '% Used',
        info: {
          body: 'Share of AI answers that cited this domain.',
          formula: '(Answers Citing This Domain / Answers in View) × 100',
        },
      },
      cell: ({ row }) => (
        <span className="text-sm text-foreground tabular-nums">{row.original.answerPercentage.toFixed(0)}%</span>
      ),
    },
    {
      id: 'citationCount',
      accessorKey: 'citationCount',
      header: 'Citations',
      size: 110,
      meta: {
        align: 'right',
        label: 'Citations',
        info: 'How many times pages on this domain were cited, counting every answer separately.',
      },
      cell: ({ row }) => (
        <span className="text-sm text-foreground tabular-nums">{row.original.citationCount.toLocaleString()}</span>
      ),
    },
  ], [])

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader
        actions={
          <Button variant="secondary" onClick={() => goToTab(workspaceSlug, 'citations')}>
            View All
          </Button>
        }
      >
        <CardTitle
          info={
            <InfoTip
              title="Top Cited Domains"
              note="These are the pages the models already trust. Earning a mention on one is usually faster than trying to win the answer with your own site."
            >
              The websites AI answers link to most in your space, ranked by the share of answers that cite them.
            </InfoTip>
          }
        >
          Top Cited Domains
        </CardTitle>
        <CardDescription>Most frequently referenced websites in AI responses</CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        <DataTable<DomainRow>
          columns={columns}
          rows={rows}
          loading={loading}
          getRowId={(r) => r.domain}
          pageSize={10}
          pageSizeOptions={[10, 25, 50]}
          initialSort={{ colId: 'answerPercentage', dir: 'desc' }}
          // No search or Columns control here: this is a top-ten summary on the Overview, and its
          // "View All" button leads to the Citations page where both already exist.
          enableHideColumns={false}
          enableReorder={false}
          bordered={false}
          empty={{ title: 'No cited domains yet', description: 'The sites AI answers quote appear here after your prompts run.' }}
        />
      </CardContent>
    </Card>
  )
}
