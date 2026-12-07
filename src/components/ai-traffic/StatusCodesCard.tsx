'use client'

import React, { useMemo } from 'react'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { STATUS_CLASSES, statusClass, statusInfo } from '@/lib/ai-traffic/status-codes'
import { RankedBars, type RankedRow } from './RankedBarList'

export interface StatusCodeRow {
  code: number
  botVisits: number
  percentage: number
  /** Distinct pages that returned this code to a bot. */
  urls: number
  /** % change in bot visits vs the previous period. */
  change?: number
}

/**
 * What AI bots got back from the site: the share that got the page, one bar split by status class,
 * then every code actually seen as the same ranked bars as Platforms and Countries. Codes that never
 * happened are left out; the class legend still shows a 0% for a class with none.
 */
export function StatusCodesCard({ data }: { data: StatusCodeRow[] }) {
  const total = useMemo(() => data.reduce((sum, r) => sum + r.botVisits, 0), [data])
  const classes = useMemo(
    () => STATUS_CLASSES.map((c) => {
      const visits = data.filter((r) => statusClass(r.code).key === c.key).reduce((sum, r) => sum + r.botVisits, 0)
      return { ...c, visits, share: total > 0 ? (visits / total) * 100 : 0 }
    }),
    [data, total],
  )
  const rows = useMemo<RankedRow[]>(() => data.map((r) => {
    const info = statusInfo(r.code)
    return {
      key: String(r.code),
      label: info.name,
      value: r.botVisits,
      change: r.change,
      // More redirects or errors is bad news, so a rise there reads red.
      lowerIsBetter: r.code >= 300,
      leading: <Badge tone={statusClass(r.code).tone} className="tabular-nums">{r.code}</Badge>,
      details: [formatShare(r.percentage), r.urls.toLocaleString()],
      tooltip: (
        <div className="max-w-72 space-y-1">
          <p className="font-semibold">{info.meaning}</p>
          <p className="opacity-70">{info.action}</p>
        </div>
      ),
    }
  }), [data])
  const failed = data.filter((r) => r.code >= 400)
  const failedVisits = failed.reduce((sum, r) => sum + r.botVisits, 0)
  const failedUrls = failed.reduce((sum, r) => sum + r.urls, 0)

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader
        actions={
          // Column headings over the row figures, same widths and gaps as RankedBars' detail columns.
          <span className="-mr-1 flex shrink-0 items-center gap-6 text-xs text-muted-foreground">
            <span className="w-20 text-right">Share</span>
            <span className="w-20 text-right">URLs</span>
            <span className="w-16 text-right">Change</span>
            <span className="w-16 text-right">Bot visits</span>
          </span>
        }
      >
        <CardTitle info="What your server sent back when an AI bot asked for a page. Only a success means the bot could read it; redirects cost it an extra hop, and errors mean it got nothing.">
          Crawl responses
        </CardTitle>
      </CardHeader>
      {total > 0 && (
        <div className="px-5 pb-3">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">{formatShare(classes[0].share)}</span>
            <span className="text-sm text-foreground-secondary">of bot visits got the page</span>
            <span className="ml-auto text-sm text-muted-foreground">
              {failed.length
                ? `${failedVisits.toLocaleString()} failed on ${failedUrls.toLocaleString()} ${failedUrls === 1 ? 'URL' : 'URLs'}`
                : 'No errors'}
            </span>
          </div>
          <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label="Bot visits by status class">
            {classes.filter((c) => c.visits > 0).map((c) => (
              <div key={c.key} className="h-full" style={{ width: `${c.share}%`, background: `var(--tone-${c.tone}-solid)` }} />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-secondary">
            {classes.map((c) => (
              <span key={c.key} className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: `var(--tone-${c.tone}-solid)` }} />
                {c.label} <span className="tabular-nums text-muted-foreground">{formatShare(c.share)}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      <RankedBars rows={rows} rowClassName="h-11" empty={{ title: 'No bot visits in this period' }} />
    </Card>
  )
}

/** One decimal under 10% so a small error rate still reads, whole numbers above. */
function formatShare(pct: number): string {
  if (pct > 0 && pct < 0.1) return '<0.1%'
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`
}
