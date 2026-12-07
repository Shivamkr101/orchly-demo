'use client'
import { ArrowDownTrayIcon, ChevronLeftIcon, ChevronRightIcon, ArrowsPointingOutIcon } from '@heroicons/react/24/outline'

import React, { useState, useEffect, useRef } from 'react'
import { useParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { Branding, ReportData, ShareTarget } from './types'
import { shareReport, useReportPdf } from './report-actions'
import { useSlideNavigation } from './useSlideNavigation'
import { Slide1 } from './sections/TitleSlide'
import { Slide2, Slide3, Slide4 } from './sections/AiOverviewSlides'
import { Slide5, Slide6, Slide7 } from './sections/AiPlatformSlides'
import { Slide8, Slide9 } from './sections/AiQuerySlides'
import { Slide10, SlideMentionGap } from './sections/AiSentimentSlides'
import { OrganicOverviewSlide, OrganicPagesKeywordsSlide } from './sections/OrganicSlides'
import { SocialOverviewSlide, SocialTopMentionsSlide } from './sections/SocialSlides'
import { Slide11 } from './sections/RecommendationsSlide'

export default function SharedReportPage() {
  const params = useParams()
  const token = params?.token as string
  const [reportData, setReportData] = useState<ReportData | null>(null)
  const [branding, setBranding] = useState<Branding | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentSlide, setCurrentSlide] = useState(0)
  const slidesContainerRef = useRef<HTMLDivElement>(null)
  const [isPdfMode, setIsPdfMode] = useState(false)
  const [isPdfAllMode, setIsPdfAllMode] = useState(false)
  const [isPresentMode, setIsPresentMode] = useState(false)

  // The PDF renderer opens ?pdf=true&all=true (every slide stacked) or ?pdf=true&slide=N.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const urlParams = new URLSearchParams(window.location.search)
    const pdfMode = urlParams.get('pdf') === 'true'
    const allSlides = urlParams.get('all') === 'true'
    setIsPdfMode(pdfMode)
    setIsPdfAllMode(pdfMode && allSlides)
    if (pdfMode && allSlides) return
    const slideIndex = urlParams.get('slide')
    if (slideIndex) setCurrentSlide(parseInt(slideIndex, 10))
  }, [])

  // Leaving fullscreen (Esc) ends present mode.
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsPresentMode(false)
      }
    }
    
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
    }
  }, [])

  const fetchReport = async () => {
    try {
      const reportResponse = await fetch(`/api/shared-reports/${token}`)
      if (!reportResponse.ok) {
        const errorData = await reportResponse.json()
        throw new Error(errorData.error || 'Failed to load report')
      }
      const reportMeta = await reportResponse.json()
      setBranding(reportMeta.branding)

      const dataResponse = await fetch(`/api/shared-reports/${token}/data`)
      if (!dataResponse.ok) {
        const errorData = await dataResponse.json()
        throw new Error(errorData.error || 'Failed to load report data')
      }
      const data = await dataResponse.json()
      setReportData(data)
    } catch (err) {
      setError(errorMessage(err, 'Failed to load report'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (token) fetchReport()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the loader reads only token
  }, [token])

  const handleShare = (type: ShareTarget) => shareReport(type, reportData)
  // Built before the hooks below, so navigation is bounded by the slides actually shown.
  const slides = reportData ? buildSlides(reportData, branding, handleShare) : []
  const { nextSlide, prevSlide } = useSlideNavigation(slides.length, setCurrentSlide)
  const { downloadingPDF, pdfProgress, handleDownloadPDF } = useReportPdf(token, reportData)

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3 text-sm text-foreground-secondary">
          <Spinner />
          Loading report...
        </div>
      </div>
    )
  }

  if (error || !reportData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center max-w-md">
          <h1 className="heading-page mb-2">Report not found</h1>
          <p className="text-foreground-secondary">{error || 'This link does not point to a report any more, or it has expired.'}</p>
        </div>
      </div>
    )
  }

  const totalSlides = slides.length
  const maxSlideIndex = totalSlides - 1

  return (
    <div className={cn("min-h-screen", isPdfMode ? "bg-background" : "bg-subtle", "print:bg-background")}>
      {/* Slide Carousel Container */}
      <div className="relative h-screen overflow-hidden">
        {/* Navigation Controls - Hide in PDF mode and present mode */}
        {!isPdfMode && !isPresentMode && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-background/80 border-b border-border print:hidden">
          <div className="max-w-7xl mx-auto px-2 sm:px-4 md:px-6 py-2 sm:py-3 flex items-center justify-between">
            <div className="flex items-center gap-1 sm:gap-2 md:gap-4">
              <Button variant="ghost" onClick={prevSlide} disabled={currentSlide === 0} size="icon" aria-label="Previous slide">
                <ChevronLeftIcon />
              </Button>
              <span className="text-xs sm:text-sm text-foreground-secondary whitespace-nowrap">
                {currentSlide + 1} / {totalSlides}
              </span>
              <Button variant="ghost" onClick={nextSlide} disabled={currentSlide === maxSlideIndex} size="icon" aria-label="Next slide">
                <ChevronRightIcon />
              </Button>
            </div>
            <div className="flex items-center gap-1 sm:gap-2">
              <Button
                variant="secondary"
                onClick={handleDownloadPDF}
                disabled={downloadingPDF}
                className="relative overflow-hidden min-w-30"
              >
                {downloadingPDF ? (
                  <>
                    <div
                      className="absolute inset-0 bg-interactive transition-all duration-300 ease-out"
                      style={{ width: `${pdfProgress}%` }}
                    />
                    <span className="relative z-10 text-xs font-medium text-primary-foreground flex items-center gap-1.5">
                      {pdfProgress < 90 ? (
                        <>
                          <ArrowDownTrayIcon className="h-3.5 w-3.5 animate-pulse" />
                          {pdfProgress}%
                        </>
                      ) : pdfProgress < 100 ? (
                        <>
                          <ArrowDownTrayIcon className="h-3.5 w-3.5" />
                          Finalizing...
                        </>
                      ) : (
                        <>
                          <ArrowDownTrayIcon className="h-3.5 w-3.5" />
                          Done
                        </>
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <ArrowDownTrayIcon />
                    <span className="hidden sm:inline">Download</span>
                  </>
                )}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  if (!isPresentMode) {
                    setIsPresentMode(true)
                    if (document.documentElement.requestFullscreen) {
                      document.documentElement.requestFullscreen()
                    }
                  } else {
                    setIsPresentMode(false)
                    if (document.exitFullscreen) {
                      document.exitFullscreen()
                    }
                  }
                }}
                size="icon"
                title={isPresentMode ? 'Exit Presentation Mode' : 'Enter Presentation Mode'}
                aria-label={isPresentMode ? 'Exit Presentation Mode' : 'Enter Presentation Mode'}
              >
                <ArrowsPointingOutIcon />
              </Button>
            </div>
          </div>
        </div>
        )}

        {/* Slide Indicators - Hide in PDF mode and present mode */}
        {!isPdfMode && !isPresentMode && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 print:hidden">
          <div className="flex gap-2 bg-background/80 px-4 py-2 rounded-full border border-border">
            {slides.map((_, idx) => (
              <button
                key={idx}
                onClick={() => setCurrentSlide(idx)}
                className={cn(
                  "w-2 h-2 rounded-full transition-all",
                  currentSlide === idx ? "bg-primary w-8" : "bg-border-emphasis"
                )}
              />
            ))}
          </div>
        </div>
        )}

        {/* Slides */}
        <div
          ref={slidesContainerRef}
          className={cn(
            "flex",
            isPdfAllMode
              ? "flex-col h-auto min-h-screen"
              : isPdfMode
              ? "h-full transition-none"
              : "h-full transition-transform duration-500 ease-in-out"
          )}
          style={isPdfAllMode
            ? { transform: 'none' }
            : { transform: `translateX(-${currentSlide * 100}%)` }
          }
        >
          {slides}
        </div>
      </div>
    </div>
  )
}

/** The deck for one report: which slides appear depends on its sections and data. */
function buildSlides(reportData: ReportData, branding: Branding | null, handleShare: (type: ShareTarget) => void): React.ReactNode[] {
  const brandName = reportData.workspace.primary_brand_name || 'Your Brand'
  const brandDomain = reportData.workspace.primary_brand_domain || ''
  const includedSections = reportData.report.included_sections || ['ai_search']

  // Build slides array dynamically based on included_sections
  const slides: React.ReactNode[] = []

  // Title slide always first
  slides.push(<Slide1 key="title" branding={branding} brandName={brandName} brandDomain={brandDomain} includedSections={includedSections} />)

  // AI Search slides
  if (includedSections.includes('ai_search')) {
    slides.push(<Slide2 key="ai-context" />)
    slides.push(<Slide3 key="ai-pillars" />)
    slides.push(<Slide4 key="ai-metrics" brandName={brandName} metrics={reportData.metrics} competitors={reportData.competitors} workspace={reportData.workspace} />)
    slides.push(<Slide5 key="ai-platforms" brandName={brandName} byPlatform={reportData.byPlatform} />)
    slides.push(<Slide6 key="ai-competitors" brandName={brandName} competitors={reportData.competitors} />)
    slides.push(<Slide7 key="ai-topics" brandName={brandName} topicPerformance={reportData.topicPerformance} />)
    slides.push(<Slide8 key="ai-queries" brandName={brandName} queryPerformance={reportData.queryPerformance} />)
    slides.push(<Slide9 key="ai-citations" topDomains={reportData.topDomains} citationMetrics={reportData.citationMetrics} />)
    if (reportData.mentionGap?.length) {
      slides.push(<SlideMentionGap key="ai-mention-gap" brandName={brandName} mentionGap={reportData.mentionGap} summary={reportData.mentionGapSummary} />)
    }
    slides.push(<Slide10 key="ai-sentiment" brandName={brandName} sentimentData={reportData.sentimentData} />)
  }

  // Organic Search slides
  if (includedSections.includes('organic_search') && reportData.organicData) {
    slides.push(<OrganicOverviewSlide key="organic-overview" brandName={brandName} data={reportData.organicData} />)
    slides.push(<OrganicPagesKeywordsSlide key="organic-pages" data={reportData.organicData} />)
  }

  // Social Listening slides
  if (includedSections.includes('social_listening') && reportData.socialListeningData) {
    slides.push(<SocialOverviewSlide key="social-overview" brandName={brandName} data={reportData.socialListeningData} />)
    slides.push(<SocialTopMentionsSlide key="social-mentions" data={reportData.socialListeningData} />)
  }

  // Recommendations slide always last
  slides.push(<Slide11 key="recommendations" brandName={brandName} brandDomain={brandDomain} metrics={reportData.metrics} recommendations={reportData.recommendations} handleShare={handleShare} />)
  return slides
}
