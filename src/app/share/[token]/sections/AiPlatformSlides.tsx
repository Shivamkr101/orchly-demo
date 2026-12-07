'use client'

import { EmptyState } from '@/components/ui/empty-state'
import { EntityBarChart } from '@/components/ui/charts'
import { platformLogo, platformName } from '@/lib/platforms'
import { getBrandFavicon, getFaviconUrl } from '@/lib/favicon'
import { Slide } from './Slide'
import type { ReportCompetitor, ReportData } from '../types'

// Slide 5: Platform Performance Heatmap
export function Slide5({ brandName, byPlatform }: { brandName: string; byPlatform: ReportData['byPlatform'] }) {
  const platformData = byPlatform.map((p) => ({
    platform: platformName(p.model),
    model: p.model,
    visibility: p.avgVisibilityScore || 0,
    citations: p.citations || 0,
    position: p.avgPosition || null,
    sentiment: p.avgSentiment || null,
  }))

  // Color function based on visibility score (green/yellow/red)
  const getVisibilityColor = (value: number) => {
    if (value === 0 || value === null) return { bg: 'bg-subtle', text: 'text-muted-foreground' }
    if (value >= 50) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
    if (value >= 30) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
    return { bg: 'tone-red bg-tone', text: 'tone-red text-tone-fg' }
  }

  // Color function for other metrics (citations, position, sentiment)
  const getMetricColor = (value: number, metric: 'citations' | 'position' | 'sentiment', allValues: number[]) => {
    if (value === 0 || value === null) return { bg: 'bg-subtle', text: 'text-muted-foreground' }
    
    if (metric === 'position') {
      // Lower position is better (inverse)
      if (value <= 2) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      if (value <= 3) return { bg: 'tone-lime bg-tone', text: 'tone-lime text-tone-fg' }
      if (value <= 5) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
      return { bg: 'tone-orange bg-tone', text: 'tone-orange text-tone-fg' }
    } else if (metric === 'sentiment') {
      if (value >= 70) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      if (value >= 50) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
      return { bg: 'tone-red bg-tone', text: 'tone-red text-tone-fg' }
    } else {
      // Citations - use relative comparison
      const nonZeroValues = allValues.filter(v => v > 0 && v !== null)
      if (nonZeroValues.length === 0) return { bg: 'bg-subtle', text: 'text-muted-foreground' }
      const min = Math.min(...nonZeroValues)
      const max = Math.max(...nonZeroValues)
      if (max === min) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      const relativePosition = (value - min) / (max - min)
      if (relativePosition >= 0.6) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      if (relativePosition >= 0.3) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
      return { bg: 'tone-red bg-tone', text: 'tone-red text-tone-fg' }
    }
  }

  // Get all values for each metric for relative comparison
  const citationValues = platformData.map((p) => p.citations)
  const positionValues = platformData.map((p) => p.position || 999).filter((v: number) => v !== 999)
  const sentimentValues = platformData.map((p) => p.sentiment || 0).filter((v: number) => v > 0)

  // Dynamic summary text based on strong/weak platforms
  const getSummaryText = (): { parts: string[], boldIndices: number[] } => {
    const sortedByVisibility = [...platformData].sort((a, b) => b.visibility - a.visibility)
    const strongest = sortedByVisibility[0]
    const weakest = sortedByVisibility[sortedByVisibility.length - 1]
    
    if (!strongest || !weakest) {
      return { parts: [], boldIndices: [] }
    }
    
    const strongestName = strongest.platform
    const weakestName = weakest.platform
    
    const parts: string[] = []
    const boldIndices: number[] = []
    
    parts.push(`${brandName} performs `)
    boldIndices.push(1)
    parts.push(`strongest`)
    parts.push(` on `)
    boldIndices.push(3)
    parts.push(strongestName)
    parts.push(`, where it receives the `)
    boldIndices.push(6)
    parts.push(`highest visibility`)
    parts.push(` and `)
    
    // CheckIcon sentiment
    if (strongest.sentiment && strongest.sentiment >= 60) {
      parts.push(`most `)
      boldIndices.push(parts.length)
      parts.push(`positive sentiment`)
    } else {
      parts.push(`strong performance`)
    }
    
    parts.push(`.`)
    
    if (weakest.visibility < strongest.visibility * 0.7) {
      parts.push(` `)
      parts.push(`${weakestName}`)
      boldIndices.push(parts.length - 1)
      parts.push(` shows `)
      boldIndices.push(parts.length)
      parts.push(`room for improvement`)
      parts.push(`, with lower visibility and citation rates.`)
    }
    
    return { parts, boldIndices }
  }

  const summary = getSummaryText()

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Platform Performance</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          How does {brandName} perform across different AI platforms?
        </h2>
        {summary && summary.parts.length > 0 && (
          <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
            {summary.parts.map((part: string, idx: number) => (
              <span key={idx}>
                {part}
              </span>
            ))}
          </p>
        )}

        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="text-left py-3 px-4 text-xs font-semibold text-foreground-secondary uppercase tracking-wider sticky left-0 bg-background z-10">Platform</th>
                <th className="text-center py-3 px-4 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Visibility</th>
                <th className="text-center py-3 px-4 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Citations</th>
                <th className="text-center py-3 px-4 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Position</th>
                <th className="text-center py-3 px-4 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Sentiment</th>
              </tr>
            </thead>
            <tbody>
              {platformData.map((p, idx) => {
                const visColor = getVisibilityColor(p.visibility)
                const citColor = getMetricColor(p.citations, 'citations', citationValues)
                const posColor = p.position ? getMetricColor(p.position, 'position', positionValues) : { bg: 'bg-subtle', text: 'text-muted-foreground' }
                const sentColor = p.sentiment ? getMetricColor(p.sentiment, 'sentiment', sentimentValues) : { bg: 'bg-subtle', text: 'text-muted-foreground' }

                return (
                  <tr key={idx} className="border-b border-border">
                    <td className="py-4 px-4 sticky left-0 bg-background z-10">
                      <div className="flex items-center gap-3">
                        <img
                          src={platformLogo(p.model)}
                          alt={p.platform}
                          width={24}
                          height={24}
                          className="object-contain shrink-0"
                        />
                        <span className="text-sm font-medium text-foreground">{p.platform}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="relative group">
                        <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${visColor.bg}`}>
                          <span className={`text-sm font-semibold ${visColor.text}`}>
                            {p.visibility.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="relative group">
                        <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${citColor.bg}`}>
                          <span className={`text-sm font-semibold ${citColor.text}`}>
                            {p.citations}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="relative group">
                        <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${posColor.bg}`}>
                          <span className={`text-sm font-semibold ${posColor.text}`}>
                            {p.position ? p.position.toFixed(1) : '-'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="relative group">
                        <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${sentColor.bg}`}>
                          <span className={`text-sm font-semibold ${sentColor.text}`}>
                            {p.sentiment ? `${p.sentiment}/100` : '-'}
                          </span>
                        </div>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Slide>
  )
}

// Slide 6: Competitive Landscape - Vertical Bar Chart
export function Slide6({ brandName, competitors }: { brandName: string; competitors: ReportCompetitor[] }) {
  // Calculate Visibility Score for each competitor - ensure primary brand is always included
  const validCompetitors = competitors?.filter((c) => c != null) || []
  const primaryBrand = validCompetitors.find((c) => c?.isPrimaryBrand)
  const otherCompetitors = validCompetitors.filter((c) => !c?.isPrimaryBrand)
  
  // Sort competitors by visibility score (descending)
  const sortedCompetitors = otherCompetitors.sort((a, b) => b.avgVisibilityScore - a.avgVisibilityScore)
  
  // Take top 9 competitors, then add primary brand if not already in top 9
  // Sort all together by visibility score to position primary brand correctly
  const top9Competitors = sortedCompetitors.slice(0, 9)
  const allCompetitors = [...top9Competitors]
  
  // Add primary brand if not already in top 9, or if it's in top 9, ensure it's included
  if (primaryBrand) {
    const primaryInTop9 = top9Competitors.some((c) => c?.competitorName === primaryBrand?.competitorName)
    if (!primaryInTop9) {
      allCompetitors.push(primaryBrand)
    }
  }
  
  // Sort all by visibility score to position primary brand correctly (not necessarily first)
  const chartData = allCompetitors
    .filter((comp) => comp != null)
    .sort((a, b) => (b?.avgVisibilityScore || 0) - (a?.avgVisibilityScore || 0))
    .slice(0, 11) // Limit to 11 total (10 competitors + own brand)
    .map((comp) => {
      return {
        name: comp?.competitorName,
        visibilityScore: comp?.avgVisibilityScore || 0,
        isPrimary: comp?.isPrimaryBrand || false,
        domain: comp?.domain,
      }
    })
    .filter((item) => item.name) // Filter out entries without name

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Competitive Landscape</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          How does {brandName} compare to competitors?
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
          Visibility scores across AI-generated responses in your category.
        </p>

        <div className="flex-1 min-h-0 w-full" style={{ minHeight: '250px' }}>
          <EntityBarChart
            className="h-full"
            format="percent"
            tooltipLabel="Visibility Score"
            label="Visibility score by brand"
            items={chartData.map((d) => ({
              id: d.name,
              name: d.name,
              icon: getBrandFavicon(d.name, d.domain, 24),
              isOwn: d.isPrimary,
              value: d.visibilityScore,
            }))}
          />
        </div>
      </div>
    </Slide>
  )
}

// Slide 7: Topic Performance - Heatmap format matching Platform Performance
export function Slide7({ brandName, topicPerformance }: { brandName: string; topicPerformance: ReportData['topicPerformance'] }) {
  const topicData = (topicPerformance || []).slice(0, 10) // Limit to top 10 topics

  // Top brand-rank columns to show (overview shows up to 10; a slide is narrower, so cap at 5).
  const RANKS = [1, 2, 3, 4, 5]

  // Get all values for each metric for relative comparison
  const positionValues = topicData.map((t) => t.position || 999).filter((v: number) => v !== 999)
  const sentimentValues = topicData.map((t) => t.sentiment || 0).filter((v: number) => v > 0)

  // Color functions matching Slide 5 (Platform Performance)
  const getVisibilityColor = (value: number) => {
    if (value === 0 || value === null) return { bg: 'bg-subtle', text: 'text-muted-foreground' }
    if (value >= 50) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
    if (value >= 30) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
    return { bg: 'tone-red bg-tone', text: 'tone-red text-tone-fg' }
  }

  const getMetricColor = (value: number, metric: 'citations' | 'position' | 'sentiment', allValues: number[]) => {
    if (value === 0 || value === null) return { bg: 'bg-subtle', text: 'text-muted-foreground' }
    
    if (metric === 'position') {
      // Lower position is better (inverse)
      if (value <= 2) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      if (value <= 3) return { bg: 'tone-lime bg-tone', text: 'tone-lime text-tone-fg' }
      if (value <= 5) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
      return { bg: 'tone-orange bg-tone', text: 'tone-orange text-tone-fg' }
    } else if (metric === 'sentiment') {
      if (value >= 70) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      if (value >= 50) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
      return { bg: 'tone-red bg-tone', text: 'tone-red text-tone-fg' }
    } else {
      // Citations - use relative comparison
      const nonZeroValues = allValues.filter(v => v > 0 && v !== null)
      if (nonZeroValues.length === 0) return { bg: 'bg-subtle', text: 'text-muted-foreground' }
      const min = Math.min(...nonZeroValues)
      const max = Math.max(...nonZeroValues)
      if (max === min) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      const relativePosition = (value - min) / (max - min)
      if (relativePosition >= 0.6) return { bg: 'tone-green bg-tone', text: 'tone-green text-tone-fg' }
      if (relativePosition >= 0.3) return { bg: 'tone-yellow bg-tone', text: 'tone-yellow text-tone-fg' }
      return { bg: 'tone-red bg-tone', text: 'tone-red text-tone-fg' }
    }
  }

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Topic Performance</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          How does {brandName} perform across different topics?
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
          Topic-level visibility, sentiment, and position, with the brands AI ranks highest for each topic.
        </p>

        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="text-left py-3 px-4 text-xs font-semibold text-foreground-secondary uppercase tracking-wider sticky left-0 bg-background z-10">Topic</th>
                <th className="text-center py-3 px-3 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Visibility</th>
                <th className="text-center py-3 px-3 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Sentiment</th>
                <th className="text-center py-3 px-3 text-xs font-semibold text-foreground-secondary uppercase tracking-wider">Position</th>
                {RANKS.map((r) => (
                  <th key={r} className="text-center py-3 px-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">#{r}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {topicData.length > 0 ? (
                topicData.map((t, idx) => {
                  const visColor = getVisibilityColor(t.visibility)
                  const posColor = t.position ? getMetricColor(t.position, 'position', positionValues) : { bg: 'bg-subtle', text: 'text-muted-foreground' }
                  const sentColor = t.sentiment ? getMetricColor(t.sentiment, 'sentiment', sentimentValues) : { bg: 'bg-subtle', text: 'text-muted-foreground' }
                  const brands = t.brands || []

                  return (
                    <tr key={idx} className="border-b border-border">
                      <td className="py-4 px-4 sticky left-0 bg-background z-10">
                        <span className="text-sm font-medium text-foreground">{t.topicName}</span>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="relative group">
                          <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${visColor.bg}`}>
                            <span className={`text-sm font-semibold ${visColor.text}`}>
                              {t.visibility.toFixed(1)}%
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="relative group">
                          <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${sentColor.bg}`}>
                            <span className={`text-sm font-semibold ${sentColor.text}`}>
                              {t.sentiment ? `${t.sentiment}/100` : '-'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="relative group">
                          <div className={`h-10 rounded flex items-center justify-center transition-all group-hover:ring-2 group-hover:ring-interactive group-hover:ring-offset-1 ${posColor.bg}`}>
                            <span className={`text-sm font-semibold ${posColor.text}`}>
                              {t.position ? t.position.toFixed(1) : '-'}
                            </span>
                          </div>
                        </div>
                      </td>
                      {RANKS.map((r) => {
                        const b = brands[r - 1]
                        return (
                          <td key={r} className="py-3 px-2 text-center">
                            {b ? (
                              <div className="relative group/brand inline-flex justify-center">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={getFaviconUrl(b.domain || `${(b.name || '').toLowerCase().replace(/\s+/g, '')}.com`)}
                                  alt={b.name || ''}
                                  className={`w-6 h-6 rounded-full object-cover bg-background border border-border ${b.isPrimary ? 'ring-2 ring-primary ring-offset-1' : ''}`}
                                />
                                <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 whitespace-nowrap rounded bg-inverse px-1.5 py-0.5 text-2xs font-medium text-primary-foreground opacity-0 group-hover/brand:opacity-100 transition-opacity z-20">
                                  {b.name}{b.isPrimary ? ' (You)' : ''}
                                </span>
                              </div>
                            ) : (
                              <span className="text-inverse-foreground text-xs">-</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={4 + RANKS.length} className="p-0">
                    <EmptyState variant="section" title="No topic data in this period" />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Slide>
  )
}
