'use client'

import React from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { SharePill } from '../SharePill'
import { InfoTip } from '@/components/ui/info-tip'
import { typeTone, TypeIcon } from './citationCells'

interface CitationsSmallChartsProps {
  ownerCounts?: { ourBrand: number; competitors: number; others: number }
  contentTypeCounts?: Record<string, number>
  sourceTypeCounts?: Record<string, number>
  loading?: boolean
}

const formatLabel = (text: string) =>
  text
    .split(/[-_]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')

/** Share of each type, largest first, dropping types that round to 0%. */
function shares(counts?: Record<string, number>) {
  if (!counts) return []
  const total = Object.values(counts).reduce((sum, c) => sum + c, 0)
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => ({ label: type, name: formatLabel(type), percentage: Math.round((count / total) * 100) }))
    .filter((item) => item.percentage > 0)
}

/**
 * Types as tags whose fill runs to their share, in the tone the citation tables give the same type,
 * so a type wears one colour across the page.
 */
function TypeShareList({ items, empty }: { items: ReturnType<typeof shares>; empty: { title: string; description: string } }) {
  if (!items.length) return <EmptyState variant="section" height="fit" art="pie" title={empty.title} />
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <SharePill key={item.label} tone={typeTone(item.label)} pct={item.percentage}>
          <TypeIcon type={item.label} />
          <span>{item.name}</span>
          <span className="font-semibold">{item.percentage}%</span>
        </SharePill>
      ))}
    </div>
  )
}

const OWNERS = [
  { key: 'ourBrand', label: 'Our Brand', fill: 'bg-owner-brand' },
  { key: 'competitors', label: 'Competitors', fill: 'bg-owner-competitor' },
  { key: 'others', label: 'Others', fill: 'bg-owner-other' },
] as const

export function CitationsSmallCharts({
  ownerCounts,
  contentTypeCounts,
  sourceTypeCounts,
  loading = false,
}: CitationsSmallChartsProps) {
  const totalOwner = ownerCounts ? ownerCounts.ourBrand + ownerCounts.competitors + ownerCounts.others : 0
  const ownerPercentages = ownerCounts && totalOwner > 0
    ? {
        ourBrand: Math.round((ownerCounts.ourBrand / totalOwner) * 100),
        competitors: Math.round((ownerCounts.competitors / totalOwner) * 100),
        others: Math.round((ownerCounts.others / totalOwner) * 100),
      }
    : null

  const contentData = shares(contentTypeCounts)
  const sourceData = shares(sourceTypeCounts)

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <Card key={i}>
            <CardHeader>
              <Skeleton className="h-4 w-32" />
            </CardHeader>
            <CardContent className="space-y-3">
              {[1, 2, 3].map((j) => (
                <div key={j} className="space-y-2">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-2" />
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <Card>
        <CardHeader>
          <CardTitle
            info={
              <InfoTip
                title="Citation by Owner"
                note="A high “others” share is normal and often good news. It means review sites, forums and press are carrying your category, and those are pages you can go earn a mention on."
              >
                Who owns the pages AI answers linked to: your own site, a tracked competitor&apos;s, or anyone else.
              </InfoTip>
            }
          >
            Citation by Owner
          </CardTitle>
          <CardDescription>Distribution of citations across brand categories</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {ownerPercentages ? (
            <>
              <div className="flex h-8 w-full overflow-hidden rounded-lg bg-track">
                {OWNERS.map((o) => ownerPercentages[o.key] > 0 && (
                  <div
                    key={o.key}
                    className={cn(o.fill, 'flex items-center justify-center text-xs font-medium text-primary-foreground transition-all')}
                    style={{ width: `${ownerPercentages[o.key]}%` }}
                  >
                    {ownerPercentages[o.key] > 8 && `${ownerPercentages[o.key]}%`}
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                {OWNERS.map((o) => (
                  <div key={o.key} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <div className={cn(o.fill, 'size-3 rounded-sm')} />
                      <span className="text-foreground-secondary">{o.label}</span>
                    </div>
                    <span className="font-medium text-foreground">{ownerPercentages[o.key]}%</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              variant="section"
              height="fit"
              art="pie"
              title="No data for this period"
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle
            info={
              <InfoTip
                title="Citation by Website Type"
                note="Tells you where the models go looking. If they lean on review sites, a listing there is worth more than another blog post."
              >
                What kind of site each cited page sits on, such as a review site, a forum, news or a vendor&apos;s own documentation.
              </InfoTip>
            }
          >
            Citation by Website Type
          </CardTitle>
          <CardDescription>Source categories citing your brand</CardDescription>
        </CardHeader>
        <CardContent>
          <TypeShareList
            items={sourceData}
            empty={{ title: 'No website types yet', description: 'Citations are grouped by the kind of site they come from once answers link out.' }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle
            info={
              <InfoTip title="Citation by Content Type" note="The format models reach for most is the format worth writing next.">
                What kind of page was cited: a comparison, a how-to guide, a pricing page, a product page and so on.
              </InfoTip>
            }
          >
            Citation by Content Type
          </CardTitle>
          <CardDescription>Content formats referencing your brand</CardDescription>
        </CardHeader>
        <CardContent>
          <TypeShareList
            items={contentData}
            empty={{ title: 'No content types yet', description: 'Citations are grouped by the kind of page they point to once answers link out.' }}
          />
        </CardContent>
      </Card>
    </div>
  )
}
