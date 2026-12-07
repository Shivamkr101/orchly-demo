'use client'

import { AreaChart } from '@/components/ui/charts'
import { cn } from '@/lib/utils'
import { Slide } from './Slide'
import type { OrganicData } from '../types'

export function OrganicOverviewSlide({ brandName, data }: { brandName: string; data: OrganicData }) {
  const { summary, dailyMetrics } = data
  const formatNum = (n: number) => {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
    return n.toString()
  }

  const chartData = (dailyMetrics || []).map((d) => ({
    date: d.date,
    clicks: d.total_clicks || 0,
    impressions: d.total_impressions || 0,
  }))

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2">Organic Search</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-2 sm:mb-4">
          {brandName}&apos;s Google Search Performance
        </h2>

        {/* Summary metrics */}
        <div className="grid grid-cols-4 gap-4 mb-4 sm:mb-6 shrink-0">
          {[
            { label: 'Total Clicks', value: formatNum(summary.totalClicks), color: 'text-interactive' },
            { label: 'Impressions', value: formatNum(summary.totalImpressions), color: 'tone-green text-tone-fg' },
            { label: 'Avg CTR', value: `${summary.avgCtr}%`, color: 'tone-purple text-tone-fg' },
            { label: 'Avg Position', value: summary.avgPosition?.toFixed(1) || '-', color: 'tone-orange text-tone-fg' },
          ].map((metric, i) => (
            <div key={i} className="bg-subtle rounded-lg p-3 sm:p-4 text-center">
              <p className="text-xs text-muted-foreground mb-1">{metric.label}</p>
              <p className={cn("text-lg sm:text-2xl font-semibold", metric.color)}>{metric.value}</p>
            </div>
          ))}
        </div>

        {/* Clicks & Impressions chart */}
        <div className="flex-1 min-h-0 w-full" style={{ minHeight: '180px' }}>
          <p className="text-xs font-medium text-muted-foreground mb-2">Daily Clicks & Impressions</p>
          {/* Clicks in tens beside impressions in thousands: each scales on its own axis. */}
          <AreaChart
            className="h-full"
            data={chartData}
            series={[
              { key: 'clicks', label: 'Clicks', axis: 'clicks', format: 'integer' },
              { key: 'impressions', label: 'Impressions', axis: 'impressions', format: 'integer' },
            ]}
            axes={[{ id: 'clicks', format: 'compact' }, { id: 'impressions', format: 'compact' }]}
            legend
            label="Daily clicks and impressions"
          />
        </div>
      </div>
    </Slide>
  )
}

export function OrganicPagesKeywordsSlide({ data }: { data: OrganicData }) {
  const { topPages, topKeywords } = data
  const formatNum = (n: number) => {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
    return n.toString()
  }
  const truncateUrl = (url: string) => {
    try {
      const u = new URL(url)
      const path = u.pathname.length > 35 ? u.pathname.substring(0, 35) + '...' : u.pathname
      return path || '/'
    } catch { return url.length > 40 ? url.substring(0, 40) + '...' : url }
  }

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2">Organic Search</p>
        <h2 className="text-lg sm:text-xl md:text-2xl font-semibold text-foreground mb-3 sm:mb-4">
          Top Pages & Keywords
        </h2>

        <div className="flex-1 grid grid-cols-2 gap-6 min-h-0 overflow-hidden">
          {/* Top Pages */}
          <div className="flex flex-col min-h-0">
            <h3 className="text-sm font-semibold text-foreground-secondary mb-2">Top Pages by Clicks</h3>
            <div className="flex-1 overflow-hidden space-y-1.5">
              {(topPages || []).slice(0, 7).map((page, i) => (
                <div key={i} className="flex items-center justify-between py-1.5 px-2 bg-subtle rounded text-xs">
                  <span className="text-foreground-secondary truncate flex-1 mr-2" title={page.page_url}>
                    {truncateUrl(page.page_url)}
                  </span>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold text-interactive">{formatNum(page.total_clicks)}</span>
                    <span className="text-muted-foreground w-12 text-right">#{page.avg_position?.toFixed(1)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Top Keywords */}
          <div className="flex flex-col min-h-0">
            <h3 className="text-sm font-semibold text-foreground-secondary mb-2">Top Keywords by Clicks</h3>
            <div className="flex-1 overflow-hidden space-y-1.5">
              {(topKeywords || []).slice(0, 7).map((kw, i) => (
                <div key={i} className="flex items-center justify-between py-1.5 px-2 bg-subtle rounded text-xs">
                  <span className="text-foreground-secondary truncate flex-1 mr-2">{kw.query}</span>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold text-interactive">{formatNum(kw.total_clicks)}</span>
                    <span className="text-muted-foreground w-12 text-right">#{kw.avg_position?.toFixed(1)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Slide>
  )
}
