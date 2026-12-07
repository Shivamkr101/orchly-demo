import { EmptyState } from '@/components/ui/empty-state'

const AI_LOGOS = [
  '/provider-logos/openai.png',
  '/provider-logos/anthropic.png',
  '/provider-logos/perplexity.png',
  '/provider-logos/gemini.png',
]

/**
 * Connected, but no visits recorded yet.
 *
 * Unlike GSC or GA there is no backfill to wait on: the worker logs hits as they happen, so an
 * empty dashboard means no bot or referral has arrived since setup. That is normal for a quiet
 * site on day one, and saying so is better than a dashboard of zeroes.
 */
export function AITrafficWaitingState() {
  return (
    <EmptyState
      variant="waiting"
      logos={AI_LOGOS}
      docs={['aiTraffic', 'trafficLogs']}
      title="Waiting for your first visits"
      description="Tracking is live. Visits appear here as AI crawlers reach your pages and people click through from AI answers, usually within a day."
    />
  )
}
