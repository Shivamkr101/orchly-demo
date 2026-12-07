'use client'
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import { useSearchParams } from 'next/navigation'
import { useAIVisibilityExecutionStatus } from '@/hooks/useAIVisibilityData'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'

interface AIVisibilityBannerProps {
  workspaceId: string | undefined
}

export function AIVisibilityBanner({ workspaceId }: AIVisibilityBannerProps) {
  const { data } = useAIVisibilityExecutionStatus(workspaceId)
  /*
   * Preview override, matching the dashboard's `?preview_first_run=1`. Without it the banner is
   * invisible on any workspace that has data, so the first-run experience could only ever be
   * reviewed one piece at a time. Display-only and explicit.
   */
  const searchParams = useSearchParams()
  const preview = searchParams?.get('preview_first_run')
  if (preview === '1') return <FirstRunBanner />
  if (preview === 'failed') return <FailedRunBanner />

  if (!data) return null
  if (data.enabledPromptCount === 0) return null
  // Data exists (at least one completed run) → no banner; the widgets render normally.
  if (data.hasCompletedExecution) return null

  // Runs happened but none succeeded (e.g. a transient upstream/Brightdata outage on the first
  // run). Show a clear, reassuring state instead of a blank dashboard that looks broken.
  if (data.hasFailedExecution) return <FailedRunBanner />

  return <FirstRunBanner />
}

/**
 * Full callouts, not a thin strip between the tab bar and the filter row: as a strip people missed
 * it, saw an empty dashboard and concluded the product was broken.
 */
function FailedRunBanner() {
  return (
    <div className="px-gutter pt-page-top">
      <Alert tone="warning">
        <ExclamationTriangleIcon />
        <AlertTitle>We&apos;re still generating your first insights</AlertTitle>
        <AlertDescription>
          The first run hit a temporary issue reaching the AI models, so your dashboard is empty for now. We retry
          automatically on the next scheduled run, and your visibility data appears here as soon as one completes.
          Nothing is wrong with your account.
        </AlertDescription>
      </Alert>
    </div>
  )
}

/** First run in progress: prompts exist, nothing completed or failed yet. */
function FirstRunBanner() {
  return (
    <div className="px-gutter pt-page-top">
      <Alert tone="warning">
        <Spinner />
        <AlertTitle className="flex items-center gap-2">
          Your first data is on its way
          <Badge tone="amber">
            <span className="size-1.5 animate-pulse rounded-full bg-tone-solid" />
            Running now
          </Badge>
        </AlertTitle>
        <AlertDescription>
          We&apos;re asking ChatGPT, Perplexity and Google AI your tracked questions and recording who they mention.
          This usually takes under 30 minutes. Numbers fill in as each answer arrives, so you can leave this page
          and come back.
        </AlertDescription>
      </Alert>
    </div>
  )
}
