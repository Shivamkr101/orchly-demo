'use client'

import Link from 'next/link'
import { DocumentTextIcon } from '@heroicons/react/24/outline'
import { MetricChart, type MetricDef as ChartMetric } from '@/components/ui/charts/metric-chart'
import type { Grain } from '@/components/ui/charts/format'
import { Delta } from '@/components/ui/delta'
import { Button } from '@/components/ui/button'
import { Properties, Property } from '@/components/ui/properties'
import { SOURCE_LOGO } from '@/components/organic/shared/tableCells'
import { cn } from '@/lib/utils'
import { metricDef, type MetricDef } from '@/lib/pages/fields'
import type { PageDetail } from '@/lib/pages/detail'
import { fmt, n0 } from './format'
import { pageDrawerGlanceSlot } from './slots'

const ORCHLY_LOGO = '/Orchly-icon.svg'
const SOURCE_ICON: Record<string, string> = { gsc: SOURCE_LOGO.gsc, ga4: SOURCE_LOGO.ga4, ai: ORCHLY_LOGO }
/** The tiles on Overview, in your order: AI search, Search Console, GA4. */
const OVERVIEW = ['citations', 'ai_crawls', 'ai_visits', 'prompts', 'impressions', 'clicks', 'position', 'sessions', 'users', 'conversions']

export function OverviewTab({ data, slug, grain, onGrain, refreshing }: {
  data: PageDetail
  slug: string
  grain: Grain
  onGrain: (g: Grain) => void
  refreshing?: boolean
}) {
  const values = data.summary?.values ?? {}
  // Every tile shows, connected or not: a source that is not connected says so where its numbers
  // would be, with the way to connect it, instead of the tiles quietly disappearing.
  const shown = OVERVIEW.map((k) => metricDef(k)).filter((m): m is MetricDef => !!m)
  const connectLink = (
    <Button asChild size="xs" variant="connect">
      <Link href={`/${slug}/settings/integrations`}>Connect</Link>
    </Button>
  )
  const metrics: ChartMetric[] = shown.map((m) => ({
    key: m.key,
    label: m.label,
    value: data.sources[m.source] ? fmt(m, values[m.key] ?? null) : connectLink,
    delta: !data.sources[m.source] ? undefined : m.rate
      ? <Delta value={values[`${m.key}_trend`]} decimals={1} suffix={m.format === 'position' ? '' : 'pp'} lowerIsBetter={m.lowerIsBetter} />
      : <Delta value={values[`${m.key}_trend`]} decimals={0} suffix="%" />,
    info: m.help,
    leading: <img src={SOURCE_ICON[m.source]} alt="" className="size-3.5 object-contain" />,
    axis: m.format === 'position' ? 'position' : m.key,
    format: (v: number) => fmt(m, v),
  }))
  const glance = pageDrawerGlanceSlot.filled()
  return (
    <>
      <div className={cn('transition-opacity duration-150', refreshing && 'opacity-60')} aria-busy={refreshing || undefined}>
      <MetricChart
        metrics={metrics}
        data={data.series}
        xKey="bucket"
        xFormat={(v: string) => new Date(`${v}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}
        axes={[{ id: 'position', reversed: true }]}
        defaultSelected={data.sources.gsc ? ['impressions', 'citations'] : ['citations', 'ai_crawls']}
        max={4}
        columns={5}
        defaultType="area"
        grain={{ value: grain, onChange: onGrain }}
        empty="No data for this page in this period"
      />
      </div>
      {(glance || data.content) && (
        <section className="flex flex-col gap-2">
          <h3 className="heading-section">At a glance</h3>
          <Properties>
            {glance ? (
              <pageDrawerGlanceSlot.Render data={data} slug={slug} />
            ) : data.content && (
              <Property icon={DocumentTextIcon} label="Words"><span className="tabular-nums">{n0(data.content.wordCount)}</span></Property>
            )}
          </Properties>
        </section>
      )}
    </>
  )
}
