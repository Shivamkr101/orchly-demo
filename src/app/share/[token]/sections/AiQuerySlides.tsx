'use client'

import { CheckIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { ChartBarIcon } from '@heroicons/react/24/solid'
import { EmptyState } from '@/components/ui/empty-state'
import { getBrandFavicon } from '@/lib/favicon'
import { Slide } from './Slide'
import type { ReportData } from '../types'

// Slide 8: Prompts Performance
export function Slide8({ brandName, queryPerformance }: { brandName: string; queryPerformance: ReportData['queryPerformance'] }) {
  // Get all prompts from queryPerformance
  const bestQueriesData = queryPerformance?.bestQueries || []
  const opportunitiesData = queryPerformance?.opportunities || []
  
  // Combine all prompts and deduplicate by query text
  const allPromptsMap = new Map<string, ReportData['queryPerformance']['bestQueries'][number]>()
  const combinedPrompts = [...bestQueriesData, ...opportunitiesData]
  
  combinedPrompts.forEach((p) => {
    if (p.query && p.totalExecutions > 0) {
      const key = p.query.toLowerCase().trim()
      if (!allPromptsMap.has(key)) {
        allPromptsMap.set(key, p)
      }
    }
  })
  
  const allPrompts = Array.from(allPromptsMap.values())
  
  // Sort by visibility score
  const sortedByVisibility = allPrompts.sort((a, b) => (b.avgVisibility || 0) - (a.avgVisibility || 0))
  
  // Top prompts with visibility >= 10% = Strong Visibility
  const bestQueries = sortedByVisibility
    .filter((q) => (q.avgVisibility || 0) >= 10)
    .slice(0, 4)
  
  // Prompts with visibility < 10% or no visibility = Growth Opportunities
  // IMPORTANT: Use opportunitiesData directly if available, otherwise filter from allPrompts
  const opportunities = opportunitiesData.length > 0 
    ? opportunitiesData.slice(0, 4) // Use data from API if available
    : sortedByVisibility
        .filter((q) => (q.avgVisibility || 0) < 10)
        .slice(0, 4)

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Prompt Performance</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          Which prompts drive the strongest visibility for {brandName}?
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
          Prompts with strong visibility and opportunities where there&apos;s room to grow.
        </p>

        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 md:gap-6 min-h-0 overflow-y-auto">
          <div>
            <h4 className="text-sm font-semibold text-foreground-secondary mb-4 flex items-center gap-2">
              <CheckIcon className="tone-green w-4 h-4 text-tone-solid" />
              Strong Visibility
            </h4>
            {bestQueries.length > 0 ? (
              <div className="space-y-3">
                {bestQueries.map((query, idx) => (
                  <div key={idx} className="tone-green p-4 bg-background border border-border rounded-lg hover:border-tone-ring transition-colors">
                    <div className="flex items-start gap-3">
                      <div className="tone-green p-2 bg-tone rounded-lg border border-tone-ring shrink-0">
                        <ChartBarIcon className="tone-green w-4 h-4 text-tone-fg" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-2">
                          <p className="text-sm font-medium text-foreground line-clamp-2 flex-1">{query.query || 'N/A'}</p>
                          <span className="tone-green text-xs font-semibold px-2 py-1 rounded bg-tone text-tone-fg whitespace-nowrap">
                            {(query.avgVisibility || 0).toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState variant="section" title="No strong prompts yet" />
            )}
          </div>
          <div>
            <h4 className="text-sm font-semibold text-foreground-secondary mb-4 flex items-center gap-2">
              <XMarkIcon className="tone-orange w-4 h-4 text-tone-solid" />
              Growth Opportunities
            </h4>
            {opportunities.length > 0 ? (
              <div className="space-y-3">
                {opportunities.map((query, idx) => (
                  <div key={idx} className="tone-orange p-4 bg-background border border-border rounded-lg hover:border-tone-ring transition-colors">
                    <div className="flex items-start gap-3">
                      <div className="tone-orange p-2 bg-tone rounded-lg border border-tone-ring shrink-0">
                        <ChartBarIcon className="tone-orange w-4 h-4 text-tone-fg" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-2">
                          <p className="text-sm font-medium text-foreground line-clamp-2 flex-1">{query.query || 'N/A'}</p>
                          <span className="tone-orange text-xs font-semibold px-2 py-1 rounded bg-tone text-tone-fg whitespace-nowrap">
                            {(query.avgVisibility || 0).toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState variant="section" title="No growth opportunities yet" />
            )}
          </div>
        </div>
      </div>
    </Slide>
  )
}

// Slide 9: Citation Sources
export function Slide9({ topDomains, citationMetrics }: {
  topDomains: ReportData['topDomains']
  citationMetrics: ReportData['citationMetrics']
}) {
  const topSources = topDomains.slice(0, 8)
  const remainingSources = topDomains.slice(8)
  const remainingSourcesCitations = remainingSources.reduce((sum, d) => sum + d.totalCitations, 0)
  const totalCitations = topDomains.reduce((sum, d) => sum + d.totalCitations, 0)

  // Format label helper (same as CitationsSmallCharts)
  const formatLabel = (text: string) => {
    return text
      .split(/[-_]/)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  // Get type color helper (same as CitationsSmallCharts)
  const getTypeColor = (typeName: string | null | undefined): { 
    bgHex: string;
    borderHex: string;
    textHex: string;
  } => {
    if (!typeName) {
      return {
        bgHex: 'var(--subtle)',
        borderHex: 'var(--border-strong)',
        textHex: 'var(--foreground-secondary)'
      }
    }
    
    const stringToHash = (str: string): number => {
      let hash = 0
      for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i)
        hash = ((hash << 5) - hash) + char
        hash = hash & hash
      }
      return Math.abs(hash)
    }
    
    const colors = (['blue', 'purple', 'orange', 'green', 'cyan', 'magenta', 'red', 'amber', 'pink', 'lime', 'yellow'] as const).map((tone) => ({
      bgHex: `var(--tone-${tone}-bg)`,
      borderHex: `var(--tone-${tone}-ring)`,
      textHex: `var(--tone-${tone}-fg)`,
    }))
    
    const hash = stringToHash(typeName.toLowerCase())
    const colorIndex = hash % colors.length
    return colors[colorIndex]
  }

  // Prepare content type data (limit to top 9, then "Other")
  const contentDataAll = citationMetrics?.contentTypeCounts
    ? Object.entries(citationMetrics.contentTypeCounts)
        .sort((a, b) => (b[1] || 0) - (a[1] || 0))
        .map(([type, count]) => {
          const total = Object.values(citationMetrics.contentTypeCounts).reduce((sum, c) => sum + (c || 0), 0)
          return {
            label: type,
            name: formatLabel(type),
            count: count || 0,
            percentage: total > 0 ? Math.round(((count || 0) / total) * 100) : 0
          }
        })
    : []

  const contentDataTop = contentDataAll.slice(0, 8)
  const contentDataOther = contentDataAll.slice(8)
  const otherContentPercentage = contentDataOther.reduce((sum, item) => sum + item.percentage, 0)
  const contentData = otherContentPercentage > 0 
    ? [...contentDataTop, { label: 'other', name: 'Other', count: 0, percentage: otherContentPercentage }]
    : contentDataTop

  // Prepare source type data (limit to top 9, then "Other")
  const sourceDataAll = citationMetrics?.sourceTypeCounts
    ? Object.entries(citationMetrics.sourceTypeCounts)
        .sort((a, b) => (b[1] || 0) - (a[1] || 0))
        .map(([type, count]) => {
          const total = Object.values(citationMetrics.sourceTypeCounts).reduce((sum, c) => sum + (c || 0), 0)
          return {
            label: type,
            name: formatLabel(type),
            count: count || 0,
            percentage: total > 0 ? Math.round(((count || 0) / total) * 100) : 0
          }
        })
    : []

  const sourceDataTop = sourceDataAll.slice(0, 8)
  const sourceDataOther = sourceDataAll.slice(8)
  const otherSourcePercentage = sourceDataOther.reduce((sum, item) => sum + item.percentage, 0)
  const sourceData = otherSourcePercentage > 0 
    ? [...sourceDataTop, { label: 'other', name: 'Other', count: 0, percentage: otherSourcePercentage }]
    : sourceDataTop

  const getDomainPercentage = (citations: number) => {
    return totalCitations > 0 ? Math.round((citations / totalCitations) * 100) : 0
  }

  return (
    <Slide>
      <div className="h-full flex flex-col min-h-0">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Citation Sources</p>
        <h2 className="text-lg sm:text-xl md:text-2xl lg:text-3xl font-semibold text-foreground mb-1 sm:mb-2 shrink-0">
          Which web sources influence AI answers?
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground mb-2 sm:mb-3 shrink-0">
          Top frequently cited sources and preferred content types across AI platforms.
        </p>

        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 md:gap-6 min-h-0 overflow-y-auto">
          {/* Left: Top Sources - Matching Content/Website Type Design */}
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-1">Top Frequently Cited Sources</h4>
            <p className="text-xs text-muted-foreground mb-4">Domains most frequently cited by AI platforms</p>
            {topSources.length > 0 || remainingSourcesCitations > 0 ? (
              <div className="space-y-2">
                {topSources.map((domain, idx) => {
                  const percentage = getDomainPercentage(domain.totalCitations)
                  return (
                    <div 
                      key={idx}
                      className="relative overflow-hidden rounded-md border px-3 py-1.5 bg-background"
                      style={{ borderColor: 'var(--border-strong)' }}
                    >
                      {/* Background progress bar - light gray */}
                      <div 
                        className="absolute inset-0 transition-all rounded-md bg-subtle"
                        style={{ width: `${percentage}%` }}
                      />
                      {/* Text content */}
                      <div className="relative flex items-center gap-2 text-xs font-medium" style={{ color: 'var(--foreground-secondary)' }}>
                        <img
                          src={getBrandFavicon(domain.domain, domain.domain, 16)}
                          alt=""
                          width={16}
                          height={16}
                          className="rounded shrink-0"
                          onError={(e) => {
                            e.currentTarget.src = '/default-favicon.svg'
                          }}
                        />
                        <span className="flex-1 truncate">{domain.domain}</span>
                        <span className="font-semibold">{percentage}%</span>
                      </div>
                    </div>
                  )
                })}
                {remainingSourcesCitations > 0 && (
                  <div 
                    className="relative overflow-hidden rounded-md border px-3 py-1.5 bg-background"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    {/* Background progress bar - light gray */}
                    <div 
                      className="absolute inset-0 transition-all rounded-md bg-subtle"
                      style={{ width: `${getDomainPercentage(remainingSourcesCitations)}%` }}
                    />
                    {/* Text content */}
                    <div className="relative flex items-center gap-2 text-xs font-medium" style={{ color: 'var(--foreground-secondary)' }}>
                      <span className="flex-1 truncate">Other</span>
                      <span className="font-semibold">{getDomainPercentage(remainingSourcesCitations)}%</span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState variant="section" title="No citation sources yet" />
            )}
          </div>

          {/* Middle: Preferred Content Type - Vertical layout matching CitationsSmallCharts */}
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-1">Citation by Content Type</h4>
            <p className="text-xs text-muted-foreground mb-4">Content formats referencing your brand</p>
            {contentData.length > 0 ? (
              <div className="space-y-2">
                {contentData.map((item, index) => {
                  const colors = getTypeColor(item.label)
                  
                  return (
                    <div 
                      key={index}
                      className="relative overflow-hidden rounded-md border px-3 py-1.5 bg-background"
                      style={{ borderColor: colors.borderHex }}
                    >
                      {/* Background progress bar */}
                      <div 
                        className="absolute inset-0 transition-all rounded-md"
                        style={{ 
                          width: `${item.percentage}%`,
                          backgroundColor: colors.bgHex
                        }}
                      />
                      {/* Text content */}
                      <div 
                        className="relative flex items-center gap-2 text-xs font-medium"
                        style={{ color: colors.textHex }}
                      >
                        <span>{item.name}</span>
                        <span className="font-semibold">{item.percentage}%</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <EmptyState variant="section" title="No content types yet" />
            )}
          </div>

          {/* Right: Website Type - Vertical layout matching CitationsSmallCharts */}
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-1">Citation by Website Type</h4>
            <p className="text-xs text-muted-foreground mb-4">Source categories citing your brand</p>
            {sourceData.length > 0 ? (
              <div className="space-y-2">
                {sourceData.map((item, index) => {
                  const colors = getTypeColor(item.label)
                  
                  return (
                    <div 
                      key={index}
                      className="relative overflow-hidden rounded-md border px-3 py-1.5 bg-background"
                      style={{ borderColor: colors.borderHex }}
                    >
                      {/* Background progress bar */}
                      <div 
                        className="absolute inset-0 transition-all rounded-md"
                        style={{ 
                          width: `${item.percentage}%`,
                          backgroundColor: colors.bgHex
                        }}
                      />
                      {/* Text content */}
                      <div 
                        className="relative flex items-center gap-2 text-xs font-medium"
                        style={{ color: colors.textHex }}
                      >
                        <span>{item.name}</span>
                        <span className="font-semibold">{item.percentage}%</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <EmptyState variant="section" title="No website types yet" />
            )}
          </div>
        </div>
      </div>
    </Slide>
  )
}
