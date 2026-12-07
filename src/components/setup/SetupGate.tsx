'use client'

import * as React from 'react'
import { useSearchParams } from 'next/navigation'
import { PreviewBackdrop } from '@/components/ui/empty-state'
import { RouteSkeleton } from '@/components/ui/route-skeleton'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import type { SetupFeature } from '@/lib/setup/registry'

export interface SetupApi {
  /** Re-check after the user finished a setup step; the page appears once it reports ready. */
  refresh: () => void
}

/*
 * A feature the plan includes but the workspace has not set up (docs/platform/ui-conventions.md). Sits INSIDE the
 * plan gate: FeatureGate says "upgrade", this says "set it up", the page says the rest.
 *
 *   <FeatureGate …>   (plan)
 *     <SetupGate feature="ai_traffic" preview={<AITrafficPreview />} setup={(api) => <AITrafficSetup {...api} />}>
 *       <the real page />
 *     </SetupGate>
 *
 * A workspace that has set up never waits: useSetupStatus answers from the remembered status and
 * re-checks in the background. The skeleton shows only on a first-ever visit, until the check lands.
 * `preview` is the page's own layout on sample data, relevant to the tab being opened.
 *
 * Add `?setup=1` to any gated URL to see the setup card on a workspace that is already set up.
 */
export function SetupGate({
  feature, preview, setup, children,
}: {
  feature: SetupFeature
  preview: React.ReactNode
  setup: (api: SetupApi) => React.ReactNode
  children: React.ReactNode
}) {
  const { ready, refresh } = useSetupStatus(feature)
  // ?setup=1 shows the setup card on a workspace that is already set up, to review the design.
  // Only the view is forced: the card's actions are real (adding a site adds one).
  const forced = useSearchParams()?.get('setup') === '1'
  if (!forced && ready === undefined) return <RouteSkeleton variant="page" />
  if (!forced && ready) return <>{children}</>
  return <PreviewBackdrop tall preview={preview}>{setup({ refresh })}</PreviewBackdrop>
}
