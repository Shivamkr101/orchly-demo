import { ShoppingBagIcon } from '@heroicons/react/24/outline'

import { EmptyState } from '@/components/ui/empty-state'

/**
 * Shopping has nothing to show yet.
 *
 * There is nothing to connect here: shopping rows are a by-product of the prompts AI Visibility
 * already runs, so the tab fills on its own once a prompt with buying intent triggers shopping mode.
 * That makes this a `waiting` state rather than a `blocked` one, and there is no action to offer
 * beyond the help articles: prompts are managed on AI Visibility, not on this page.
 *
 * Used by every tab that would otherwise render a blank page when the analytics call comes back
 * with nothing.
 */
export function ShoppingWaitingState() {
  return (
    <EmptyState
      variant="waiting"
      icon={ShoppingBagIcon}
      docs={['shopping', 'aiPrompts']}
      title="Waiting for your first shopping answers"
      description="Shopping data appears once prompts with buying intent run and the models answer in shopping mode."
    />
  )
}
