'use client'

import React, { useState, useEffect } from 'react'
import { FaceSmileIcon, LinkIcon, ChartBarIcon, ShareIcon } from '@heroicons/react/24/solid'
import { AreaChart, seriesColor } from '@/components/ui/charts'
import { platformLogo, platformName } from '@/lib/platforms'
import { getBrandFavicon, getFaviconUrl } from '@/lib/favicon'
import { Slide } from './Slide'
import type { ReportCompetitor, ReportData, ReportMetrics } from '../types'

// Slide 2: AI Platform Growth - Setting Context
export function Slide2() {
  // Real AI platform user growth data (always growing); users in millions.
  // Latest points reflect June 2026: ChatGPT ~1.1B, Gemini ~662M, Claude ~245M, Perplexity ~55M.
  const chartData = [
    { date: 'Nov 2022', ChatGPT: 1, Gemini: 0, Perplexity: 0, Claude: 0 },
    { date: 'Jan 2023', ChatGPT: 100, Gemini: 5, Perplexity: 2, Claude: 5 },
    { date: 'Oct 2024', ChatGPT: 400, Gemini: 90, Perplexity: 8, Claude: 30 },
    { date: 'Mar 2025', ChatGPT: 500, Gemini: 250, Perplexity: 18, Claude: 60 },
    { date: 'Jul 2025', ChatGPT: 700, Gemini: 400, Perplexity: 30, Claude: 110 },
    { date: 'Oct 2025', ChatGPT: 800, Gemini: 520, Perplexity: 40, Claude: 160 },
    { date: 'Feb 2026', ChatGPT: 950, Gemini: 600, Perplexity: 48, Claude: 200 },
    { date: 'Jun 2026', ChatGPT: 1100, Gemini: 662, Perplexity: 55, Claude: 245 },
  ]

  // Format a user count (in millions) -> "1.0B" / "800M".
  const fmtUsers = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}B` : `${Math.round(v)}M`)

  // `name` is also the data key in the rows above.
  const platforms = ['chatgpt', 'gemini', 'perplexity', 'claude']
    .map((p, i) => ({ name: platformName(p), logo: platformLogo(p), color: seriesColor(i) }))

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2">The AI Search Shift</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2">
          AI search platforms are growing faster than ever
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 md:mb-4">
          Millions of users are turning to AI for answers. As adoption accelerates, visibility in AI responses becomes critical for brands.
        </p>

        <div className="flex-1 flex flex-col min-h-0">
          {/* Platform Logos with Colors */}
          <div className="flex items-center justify-center gap-2 sm:gap-3 md:gap-4 mb-2 sm:mb-3 flex-wrap shrink-0">
            {platforms.map((platform, idx) => (
              <div key={idx} className="flex items-center gap-1 sm:gap-1.5">
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <div 
                    className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-sm"
                    style={{ backgroundColor: platform.color }}
                  />
                  <img
                    src={platform.logo}
                    alt={platform.name}
                    width={16}
                    height={16}
                    className="object-contain sm:w-5 sm:h-5"
                  />
                </div>
                <span className="text-xs sm:text-sm font-medium text-foreground-secondary">{platform.name}</span>
              </div>
            ))}
          </div>

          {/* Chart */}
          <div className="relative flex-1 min-h-0 w-full" style={{ minHeight: '200px' }}>
            <AreaChart
              className="h-full"
              data={chartData}
              series={platforms.map((pl) => ({ key: pl.name, label: pl.name, color: pl.color, format: fmtUsers }))}
              xTick={false}
              axes={[{ id: 'users', format: fmtUsers, width: 56 }]}
              label="AI search platform users over time"
            />

            {/* Always-visible callout card pinned near the latest (ChatGPT) point */}
            {(() => {
              const latest: Record<string, string | number> = chartData[chartData.length - 1]
              const ranked = [...platforms].sort((a, b) => Number(latest[b.name]) - Number(latest[a.name]))
              return (
                <div className="absolute top-1 right-2 sm:top-2 sm:right-4 z-10 rounded-xl border border-border bg-background/95 px-2.5 py-2 sm:px-3 sm:py-2.5 shadow-lg">
                  <div className="space-y-1 sm:space-y-1.5">
                    {ranked.map((platform) => (
                      <div key={platform.name} className="flex items-center gap-1.5 sm:gap-2">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: platform.color }} />
                        <img src={platform.logo} alt={platform.name} width={14} height={14} className="object-contain w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        <span className="text-2xs sm:text-xs text-foreground-secondary flex-1 mr-1">{platform.name}</span>
                        <span className="text-2xs sm:text-xs font-semibold text-foreground tabular-nums">{fmtUsers(Number(latest[platform.name]))}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })()}
          </div>
        </div>
      </div>
    </Slide>
  )
}

// Slide 3: Four Pillars of AI Presence
export function Slide3() {
  const pillars = [
    {
      name: 'Visibility Score',
      icon: ChartBarIcon,
      description: 'How often AI names your brand when users ask relevant questions.',
    },
    {
      name: 'Share of Voice',
      icon: ShareIcon,
      description: 'Your slice of the conversation compared to competitors. Shows how you stack up in your category.',
    },
    {
      name: 'Citations',
      icon: LinkIcon,
      description: 'When AI links directly to your website as a source. Indicates trust and authority.',
    },
    {
      name: 'Sentiment',
      icon: FaceSmileIcon,
      description: 'How positively AI describes your brand. Getting mentioned is good. Getting praised is better.',
    },
  ]

  const pinkColor = 'var(--tone-pink-solid)'
  const pinkBg = 'var(--tone-pink-bg)'
  const pinkBorder = 'var(--tone-pink-ring)'

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2">Understanding Your AI Presence</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2">Four Pillars of AI Presence</h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 md:mb-4">
          The four key metrics that define your brand&apos;s performance in AI-driven search.
        </p>

        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3 md:gap-4 min-h-0 content-center">
          {pillars.map((pillar, idx) => {
            const Icon = pillar.icon
            return (
              <div
                key={idx}
                className="flex flex-col gap-2 sm:gap-2.5 p-3 sm:p-4 md:p-5 rounded-xl border bg-background"
                style={{ borderColor: pinkBorder }}
              >
                <div
                  className="p-1.5 sm:p-2 rounded-lg border shrink-0 w-fit"
                  style={{
                    backgroundColor: pinkBg,
                    borderColor: pinkBorder,
                    borderWidth: '1px',
                  }}
                >
                  <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 md:w-5 md:h-5" style={{ color: pinkColor }} />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-semibold text-foreground mb-0.5 sm:mb-1">{pillar.name}</h3>
                  <p className="text-xs sm:text-sm text-foreground-secondary leading-relaxed">{pillar.description}</p>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Slide>
  )
}

// Slide 4: Visibility Breakdown
export function Slide4({ brandName, metrics, competitors, workspace }: {
  brandName: string
  metrics: ReportMetrics
  competitors: ReportCompetitor[]
  workspace: ReportData['workspace']
}) {
  const score = metrics.visibilityScore
  const nonPrimaryCompetitors = competitors?.filter((c) => c != null && !c.isPrimaryBrand) || []
  const avgCompetitorScore = nonPrimaryCompetitors.reduce((sum, c) => sum + (c?.avgVisibilityScore || 0), 0) / Math.max(nonPrimaryCompetitors.length, 1)
  const avgCompetitorShareOfVoice = nonPrimaryCompetitors.reduce((sum, c) => sum + ((c?.avgVisibilityScore || 0) / 100 * (100 / Math.max(competitors?.length || 1, 1))), 0) / Math.max(nonPrimaryCompetitors.length, 1)
  
  const brandFavicon = workspace?.primary_brand_domain 
    ? getFaviconUrl(workspace.primary_brand_domain, 128)
    : getBrandFavicon(brandName, workspace?.primary_brand_domain, 128)

  // Half-circle gauge chart - use viewport-based sizing to prevent shrinking
  const [gaugeSize, setGaugeSize] = useState(280)
  const [strokeWidth, setStrokeWidth] = useState(20)
  
  useEffect(() => {
    const updateGaugeSize = () => {
      // Use viewport height to maintain readable size
      const vh = window.innerHeight
      if (vh < 600) {
        // Very small screens - minimum readable size
        setGaugeSize(180)
        setStrokeWidth(12)
      } else if (vh < 800) {
        // Small screens
        setGaugeSize(220)
        setStrokeWidth(16)
      } else if (window.innerWidth < 768) {
        // Tablet portrait
        setGaugeSize(240)
        setStrokeWidth(18)
      } else {
        // Desktop
        setGaugeSize(280)
        setStrokeWidth(20)
      }
    }
    
    updateGaugeSize()
    window.addEventListener('resize', updateGaugeSize)
    return () => window.removeEventListener('resize', updateGaugeSize)
  }, [])
  
  const radius = (gaugeSize - strokeWidth) / 2
  const circumference = Math.PI * radius
  const offset = circumference - (score / 100) * circumference

  const getGaugeColor = (value: number) => {
    if (value >= 70) return 'var(--tone-green-solid)'
    if (value >= 50) return 'var(--tone-amber-solid)'
    return 'var(--tone-red-solid)'
  }

  const gaugeColor = getGaugeColor(score)
  
  // Simple summary text based on performance
  const getSummaryText = (value: number, brandName: string): { text: string } => {
    if (value >= 70) {
      return {
        text: `${brandName} appears consistently in AI-generated responses. AI platforms regularly mention and cite your brand when users ask about your category.`
      }
    } else if (value >= 50) {
      return {
        text: `${brandName} appears occasionally in AI-generated responses. There's room to improve visibility by expanding content coverage and optimizing for more query types.`
      }
    } else {
      return {
        text: `${brandName} rarely appears in AI-generated responses. Strong performers typically maintain visibility through consistent mentions across multiple query types.`
      }
    }
  }
  
  const formatScore = (value: number) => {
    return value % 1 === 0 ? value.toFixed(0) : value.toFixed(1)
  }

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Your Visibility Breakdown</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-2 sm:mb-3 md:mb-4 flex items-center gap-2 flex-wrap shrink-0">
          <img
            src={brandFavicon}
            alt={brandName}
            width={20}
            height={20}
            className="rounded-lg shrink-0 sm:w-6 sm:h-6 md:w-8 md:h-8"
            style={{ objectFit: 'contain' }}
            onError={(e) => {
              e.currentTarget.src = '/default-favicon.svg'
            }}
          />
          <span className="wrap-break-word">{brandName} Visibility Breakdown</span>
        </h2>

        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 md:gap-6 min-h-0">
          {/* Left: Half-circle Gauge Chart */}
          <div className="flex flex-col items-center justify-center">
            <div className="relative" style={{ width: gaugeSize, height: gaugeSize / 2 }}>
              <svg width={gaugeSize} height={gaugeSize / 2} className="overflow-visible">
                {/* Background arc */}
                <path
                  d={`M ${strokeWidth / 2} ${gaugeSize / 2} A ${radius} ${radius} 0 0 1 ${gaugeSize - strokeWidth / 2} ${gaugeSize / 2}`}
                  fill="none"
                  stroke="var(--border)"
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                />
                {/* Progress arc */}
                <path
                  d={`M ${strokeWidth / 2} ${gaugeSize / 2} A ${radius} ${radius} 0 0 1 ${gaugeSize - strokeWidth / 2} ${gaugeSize / 2}`}
                  fill="none"
                  stroke={gaugeColor}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={offset}
                  className="transition-all duration-500"
                />
              </svg>
              {/* Score display - positioned at bottom center of gauge */}
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 text-center" style={{ bottom: '10px' }}>
                <div className="text-3xl sm:text-4xl font-semibold text-foreground">
                  {formatScore(score)}
                  <span className="text-lg sm:text-xl md:text-2xl text-muted-foreground font-normal">/100</span>
                </div>
              </div>
            </div>
            {/* Summary text below gauge */}
            <div className="mt-3 sm:mt-4 md:mt-6 text-center max-w-xs px-2">
              <p className="text-xs sm:text-sm text-foreground-secondary">
                {(() => {
                  const summary = getSummaryText(score, brandName)
                  return summary.text
                })()}
              </p>
            </div>
          </div>

          {/* Right: Metrics Table */}
          <div className="flex flex-col justify-center">
            <h3 className="text-xs sm:text-sm font-semibold text-foreground-secondary mb-2 sm:mb-3 md:mb-4">Comparison</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-70">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2 sm:py-3 text-2xs sm:text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Metric</th>
                    <th className="text-right py-2 sm:py-3 text-2xs sm:text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Competitor Avg</th>
                    <th className="text-right py-2 sm:py-3 text-2xs sm:text-xs font-semibold text-foreground-secondary uppercase tracking-wider">You</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border">
                    <td className="py-2 sm:py-3 md:py-4 text-xs sm:text-sm text-foreground-secondary">Visibility Score</td>
                    <td className="py-2 sm:py-3 md:py-4 text-right text-xs sm:text-sm text-muted-foreground">{formatScore(avgCompetitorScore)}%</td>
                    <td className="py-2 sm:py-3 md:py-4 text-right text-sm sm:text-base md:text-lg font-semibold text-foreground">{formatScore(score)}%</td>
                  </tr>
                <tr className="border-b border-border">
                  <td className="py-2 sm:py-3 md:py-4 text-xs sm:text-sm text-foreground-secondary">Share of Voice</td>
                  <td className="py-2 sm:py-3 md:py-4 text-right text-xs sm:text-sm text-muted-foreground">{formatScore(avgCompetitorShareOfVoice)}%</td>
                  <td className="py-2 sm:py-3 md:py-4 text-right text-sm sm:text-base md:text-lg font-semibold text-foreground">{formatScore(metrics.shareOfVoice)}%</td>
                </tr>
                <tr className="border-b border-border">
                  <td className="py-2 sm:py-3 md:py-4 text-xs sm:text-sm text-foreground-secondary">
                    Industry Rank
                    <span className="block text-2xs sm:text-xs text-muted-foreground font-normal mt-0.5 sm:mt-1">
                      Ranked by visibility score among all competitors
                    </span>
                  </td>
                  <td className="py-2 sm:py-3 md:py-4 text-right text-xs sm:text-sm text-muted-foreground">-</td>
                  <td className="py-2 sm:py-3 md:py-4 text-right text-sm sm:text-base md:text-lg font-semibold text-foreground">
                    {metrics.industryRank ? `${metrics.industryRank} of ${metrics.totalCompetitors}` : 'N/A'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 sm:py-3 md:py-4 text-xs sm:text-sm text-foreground-secondary">Sentiment Score</td>
                  <td className="py-2 sm:py-3 md:py-4 text-right text-xs sm:text-sm text-muted-foreground">-</td>
                  <td className="py-2 sm:py-3 md:py-4 text-right text-sm sm:text-base md:text-lg font-semibold text-foreground">
                    {metrics.avgSentiment ? `${formatScore(metrics.avgSentiment)}/100` : 'N/A'}
                  </td>
                </tr>
              </tbody>
            </table>
            </div>
            <p className="text-2xs sm:text-xs text-muted-foreground mt-3 sm:mt-4 md:mt-6">
              Compared against {competitors?.filter((c) => c != null && !c.isPrimaryBrand).length || 0} competitors tracked
            </p>
          </div>
        </div>
      </div>
    </Slide>
  )
}
