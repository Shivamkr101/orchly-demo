'use client'

import { ArrowRightIcon, DocumentTextIcon, UsersIcon } from '@heroicons/react/24/outline'
import { LinkIcon, EnvelopeIcon } from '@heroicons/react/24/solid'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { getBrandFavicon, getFaviconUrl } from '@/lib/favicon'
import { Slide } from './Slide'
import type { ContentIdea, ReportData, ReportMetrics, ShareTarget } from '../types'

// Slide 11: Action Plan - Matching Searchable design
type Recommendations = NonNullable<ReportData['recommendations']>
/** A row of any of the three lists: content rows carry query and topic, link rows a url and count. */
type Opportunity = Partial<Recommendations['contentOpportunities'][number] & Recommendations['citationOpportunities'][number]>

export function Slide11({ brandName, brandDomain, metrics, recommendations, handleShare }: {
  brandName: string
  brandDomain: string
  metrics: ReportMetrics
  recommendations: ReportData['recommendations']
  handleShare: (type: ShareTarget) => void
}) {
  const visibilityScore = metrics?.visibilityScore || 0
  const percentile = metrics?.percentile || 0
  
  // Get percentile text
  const getPercentileText = () => {
    if (percentile >= 90) return 'top 10%'
    if (percentile >= 75) return 'top 25%'
    return 'average'
  }

  const contentOpportunities = recommendations?.contentOpportunities || []
  const citationOpportunities = recommendations?.citationOpportunities || []
  const communityOpportunities = recommendations?.communityOpportunities || []
  // Multi-source content ideas (prompts + AI fan-outs + cited pages). Fall back to the older
  // prompt-only opportunities so existing reports still render.
  const contentIdeasRaw = recommendations?.contentIdeas || []
  const contentIdeas = contentIdeasRaw.length > 0
    ? contentIdeasRaw
    : contentOpportunities.map((o) => ({ idea: o.query, format: '', source: 'prompt' as const, metric: '' }))

  // Format URL for display (shorten if too long)
  const formatUrl = (url: string) => {
    try {
      const urlObj = new URL(url)
      const path = urlObj.pathname.length > 30 
        ? urlObj.pathname.substring(0, 30) + '...' 
        : urlObj.pathname
      return urlObj.hostname + path
    } catch {
      return url.length > 40 ? url.substring(0, 40) + '...' : url
    }
  }

  // Get brand favicon (same as Slide 1)
  const brandFavicon = brandDomain
    ? getFaviconUrl(brandDomain, 32)
    : getBrandFavicon(brandName, brandDomain, 32)

  // Render a single opportunity row: icon badge + title/sub + impact metric (right).
  const renderOpp = (opp: Opportunity, kind: 'content' | 'citation' | 'community', idx: number) => {
    const title = kind === 'content' ? (opp.query || 'Untitled prompt') : (opp.domain || formatUrl(opp.url ?? ''))
    const sub = kind === 'content' ? (opp.topic ? `Topic: ${opp.topic}` : null) : formatUrl(opp.url ?? '')
    const metric = kind === 'content'
      ? (opp.totalExecutions ? `${opp.totalExecutions} prompts` : '')
      : (opp.count ? `${opp.count} citations` : '')
    const href = kind === 'content' ? undefined : opp.url
    return (
      <div key={idx} className="flex items-center gap-2 text-sm">
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: kind === 'content' ? 'var(--muted-foreground)' : 'var(--interactive)' }} />
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="truncate hover:underline" style={{ color: 'var(--interactive)' }}>{title}</a>
        ) : (
          <span className="text-foreground-secondary truncate">{title}</span>
        )}
        {sub && <span className="text-muted-foreground text-xs truncate hidden sm:inline">{sub}</span>}
        {metric && <span className="ml-auto shrink-0 text-xs font-semibold text-foreground-secondary tabular-nums">{metric}</span>}
      </div>
    )
  }

  // Render a content idea on one line: a small "Create {format}:" prefix + the idea text.
  const renderIdea = (it: ContentIdea, idx: number) => {
    const label = it.format ? `Create ${String(it.format).toLowerCase()}: ` : ''
    return (
      <div key={idx} className="flex items-center gap-2 text-sm">
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--tone-pink-solid)' }} />
        <span className="truncate">
          {label && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
          <span className="text-foreground-secondary">{it.idea}</span>
        </span>
      </div>
    )
  }

  return (
    <Slide>
      <div className="h-full flex flex-col relative">
        <p className="text-xs sm:text-sm text-muted-foreground uppercase tracking-wider mb-1 sm:mb-2 shrink-0">Action Plan</p>
        <div className="flex items-center gap-2 sm:gap-3 mb-1 sm:mb-2 shrink-0">
          <img
            src={brandFavicon}
            alt={brandName}
            width={32}
            height={32}
            className="rounded shrink-0"
            style={{ width: '32px', height: '32px', objectFit: 'contain' }}
            onError={(e) => {
              e.currentTarget.src = '/default-favicon.svg'
            }}
          />
          <h2 className="text-4xl font-semibold text-foreground">Next steps for {brandName}</h2>
        </div>
        <p className="text-base text-muted-foreground mb-6">
          Your current visibility score is <strong>{visibilityScore.toFixed(1)}</strong>, putting you in the {getPercentileText()} of brands. Here&apos;s how to keep climbing.
        </p>

        <div className="flex-1 grid grid-cols-2 gap-8 min-h-0 content-start">
          {/* Left: Create content + Increase citation coverage */}
          <div className="space-y-6">
            {contentIdeas.length > 0 && (
              <div className="flex items-start gap-4">
                <div className="p-2 rounded-lg border shrink-0" style={{ backgroundColor: 'var(--tone-pink-bg)', borderColor: 'var(--tone-pink-ring)', borderWidth: '1px' }}>
                  <DocumentTextIcon className="w-4 h-4" style={{ color: 'var(--tone-pink-solid)' }} />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-semibold text-foreground mb-1">Create content</h4>
                  <p className="text-sm text-muted-foreground mb-3">Topics to publish, with a format for each.</p>
                  <div className="space-y-2">
                    {contentIdeas.slice(0, 3).map((it, idx) => renderIdea(it, idx))}
                    {contentIdeas.length > 3 && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="w-1.5 h-1.5 rounded-full bg-border-emphasis" />
                        <span>+{contentIdeas.length - 3} more</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {citationOpportunities.length > 0 && (
              <div className="flex items-start gap-4">
                <div className="p-2 rounded-lg border shrink-0" style={{ backgroundColor: 'var(--tone-pink-bg)', borderColor: 'var(--tone-pink-ring)', borderWidth: '1px' }}>
                  <LinkIcon className="w-4 h-4" style={{ color: 'var(--tone-pink-solid)' }} />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-semibold text-foreground mb-1">Increase citation coverage</h4>
                  <p className="text-sm text-muted-foreground mb-3">Frequently cited pages that don&apos;t mention you yet.</p>
                  <div className="space-y-2">
                    {citationOpportunities.slice(0, 2).map((opp, idx) => renderOpp(opp, 'citation', idx))}
                    {citationOpportunities.length > 2 && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="w-1.5 h-1.5 rounded-full bg-border-emphasis" />
                        <span>+{citationOpportunities.length - 2} more</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {contentIdeas.length === 0 && citationOpportunities.length === 0 && (
              <EmptyState variant="section" title="No content recommendations yet" />
            )}
          </div>

          {/* Right: Engage with communities */}
          <div>
            {communityOpportunities.length > 0 ? (
              <div className="flex items-start gap-4">
                <div className="p-2 rounded-lg border shrink-0" style={{ backgroundColor: 'var(--tone-pink-bg)', borderColor: 'var(--tone-pink-ring)', borderWidth: '1px' }}>
                  <UsersIcon className="w-4 h-4" style={{ color: 'var(--tone-pink-solid)' }} />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-semibold text-foreground mb-1">Engage with communities</h4>
                  <p className="text-sm text-muted-foreground mb-3">High-influence Reddit and LinkedIn discussions to join.</p>
                  <div className="space-y-2">
                    {communityOpportunities.slice(0, 2).map((opp, idx) => renderOpp(opp, 'community', idx))}
                    {communityOpportunities.length > 2 && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="w-1.5 h-1.5 rounded-full bg-border-emphasis" />
                        <span>+{communityOpportunities.length - 2} more</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <EmptyState variant="section" title="No community recommendations yet" />
            )}
          </div>
        </div>

        {/* Bottom section: Share icons on left, Orchly logo on right */}
        <div className="absolute bottom-2 left-6 right-6 flex items-center justify-between">
          {/* Share icons on left */}
          <div className="flex items-center gap-4">
            <span className="text-xs text-muted-foreground font-semibold uppercase tracking-wider">Share this report</span>
            <Button
              variant="secondary"
              size="icon-lg"
              onClick={() => handleShare('linkedin')}
              aria-label="Share on LinkedIn"
            >
              <svg fill="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
              </svg>
            </Button>
            <Button
              variant="secondary"
              size="icon-lg"
              onClick={() => handleShare('twitter')}
              aria-label="Share on Twitter"
            >
              <svg fill="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path d="M23.953 4.57a10 10 0 01-2.825.775 4.958 4.958 0 002.163-2.723c-.951.555-2.005.959-3.127 1.184a4.92 4.92 0 00-8.384 4.482C7.69 8.095 4.067 6.13 1.64 3.162a4.822 4.822 0 00-.666 2.475c0 1.71.87 3.213 2.188 4.096a4.904 4.904 0 01-2.228-.616v.06a4.923 4.923 0 003.946 4.827 4.996 4.996 0 01-2.212.085 4.936 4.936 0 004.604 3.417 9.867 9.867 0 01-6.102 2.105c-.39 0-.779-.023-1.17-.067a13.995 13.995 0 007.557 2.209c9.053 0 13.998-7.496 13.998-13.985 0-.21 0-.42-.015-.63A9.935 9.935 0 0024 4.59z"/>
              </svg>
            </Button>
            <Button
              variant="secondary"
              size="icon-lg"
              onClick={() => handleShare('email')}
              aria-label="Share via Email"
            >
              <EnvelopeIcon />
            </Button>
          </div>

          {/* CTA + Orchly logo on right */}
          <div className="flex flex-col items-end gap-1.5">
            <Button asChild size="sm">
              <a href="/" target="_blank" rel="noopener noreferrer">
                See your live dashboard
                <ArrowRightIcon />
              </a>
            </Button>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>Created using</span>
              <a
                href="https://orchly.ai"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:opacity-80 transition-opacity"
              >
                <Image
                  src="/orchly-logo.svg"
                  alt="Orchly"
                  width={80}
                  height={24}
                  className="h-6 w-auto object-contain"
                />
              </a>
            </div>
          </div>
        </div>
      </div>
    </Slide>
  )
}
