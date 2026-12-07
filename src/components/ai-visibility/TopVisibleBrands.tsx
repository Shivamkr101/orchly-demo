'use client'
import { TagIcon } from '@heroicons/react/24/outline'

import React, { useMemo } from 'react'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { InfoTip } from '@/components/ui/info-tip'
import { Pager } from '@/components/ui/pager'
import { BrandRankingTable, type RankedRow } from '@/components/ui/brand-ranking-table'
import type { BrandRankings } from '@/lib/ai-visibility/brand-rankings'
import {
  DIMENSION_LABEL, METRICS, MIN_VISIBILITY, GroupLabel, RankingControls, metricValue, useRankingsCard,
  type RankingFilters, type RankingMetric, type RankingSource,
} from './brand-rankings-card'
import { Refreshing } from './refreshing'

/* Top Visible Brands by topic, platform or prompt: the tracked brands ranked within each group. */

const PAGE_SIZE = 10

function toRows(data: BrandRankings, metric: RankingMetric): RankedRow[] {
  const m = METRICS[metric]
  return data.rows.map((row) => {
    const ranked = data.brands
      .map((b) => ({ b, c: row.cells[b.id], v: metricValue(metric, row.cells[b.id]) }))
      .filter((x) => x.v != null)
      // Ties go to the more visible brand.
      .sort((x, y) => m.order * (x.v! - y.v!) || y.c.visibility - x.c.visibility)
    return {
      id: row.id,
      label: <GroupLabel dimension={data.dimension} name={row.name} />,
      brands: ranked.map(({ b, c, v }) => ({
        key: b.id, name: b.name, domain: b.domain, isOwn: b.isOwn, value: m.format(v!), change: m.change(c),
      })),
    }
  })
}

/** Copy for a card whose brands are ranked on something other than answer mentions. */
export interface RankingCopy {
  description: (dimension: string) => string
  info: (dimension: string) => React.ReactNode
  empty: string
}

export function TopVisibleBrands({ source, metrics, sampleOnly, copy, ...filters }: RankingFilters & RankingSource & { copy?: RankingCopy }) {
  const card = useRankingsCard(filters, 'platform', { source, metrics, sampleOnly })
  const { dimension, metric, data, isLoading, refreshing, page, setPage } = card
  const label = DIMENSION_LABEL[dimension]

  const rows = useMemo(() => (data ? toRows(data, metric) : []), [data, metric])

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader divided actions={<RankingControls {...card} />}>
        <CardTitle
          info={copy ? <InfoTip title={`Top Visible Brands by ${label}`}>{copy.info(label.toLowerCase())}</InfoTip> : (
            <InfoTip title={`Top Visible Brands by ${label}`}>
              Your brand and tracked competitors ranked within each {label.toLowerCase()}. Visibility is the share of answers
              that mention the brand; share of voice is its share of all brand mentions; position is where it is named on
              average, where 1 is first; sentiment is scored 0 to
              100. Position and sentiment only rank brands in at least {MIN_VISIBILITY}% of answers. Changes compare with the
              previous period of the same length.
            </InfoTip>
          )}
        >
          Top Visible Brands by {label}
        </CardTitle>
        <CardDescription>{copy ? copy.description(label.toLowerCase()) : `The brands which appear most frequently for each ${label.toLowerCase()}`}</CardDescription>
      </CardHeader>
      {isLoading ? (
        <BrandRankingTable rowHeader={label} rows={[]} loading />
      ) : rows.length ? (
        <Refreshing active={refreshing}>
          <BrandRankingTable rowHeader={label} rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} />
          <Pager page={page} pageSize={PAGE_SIZE} total={rows.length} onPage={setPage} noun={`${label.toLowerCase()}s`} className="shrink-0 border-t border-border px-5 py-3" />
        </Refreshing>
      ) : (
        <EmptyState variant="section" icon={TagIcon} title={copy?.empty ?? 'No brand mentions in this period'} />
      )}
    </Card>
  )
}
