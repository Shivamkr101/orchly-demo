'use client'

import React, { use, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useParams } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { usePageLayout } from '@/contexts/LayoutContext'
import { AITrafficHeader } from '@/components/ai-traffic/AITrafficHeader'
import { AITrafficMonitor } from '@/components/ai-traffic/AITrafficMonitor'
import { AITrafficSetup, AITrafficTabPreview } from '@/components/ai-traffic/AITrafficSetup'
import { loadAuditLogsTab, loadPagesTab, loadSettingsTab } from '@/components/ai-traffic/tab-loaders'
import { prefetchTabData, useTrafficFilters } from '@/components/ai-traffic/queries'
import { SetupGate } from '@/components/setup/SetupGate'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import { useAITrafficStore } from '@/stores/ai-traffic-store'
import { useSampleMode } from '@/lib/edition/sample'
import { FeatureGate } from '@/components/billing/FeatureGate'
import { RouteSkeleton } from '@/components/ui/route-skeleton'
import { useFeatureAccess } from '@/hooks/useFeatureAccess'

// Analytics is the landing tab and stays in the page; every other tab ships only its own code.
const PagesTab = dynamic(() => loadPagesTab().then((m) => m.PagesTab), { loading: () => <RouteSkeleton variant="page" /> })
const AuditLogsTab = dynamic(() => loadAuditLogsTab().then((m) => m.AuditLogsTab), { loading: () => <RouteSkeleton variant="page" /> })
const AITrafficSettings = dynamic(() => loadSettingsTab().then((m) => m.AITrafficSettings), { loading: () => <RouteSkeleton variant="page" /> })

export default function AITrafficTabPage({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = use(params)
  const workspaceSlug = useParams().workspaceSlug as string
  const sampleMode = useSampleMode()
  // Answered from the cached plan on first render; only a first-ever visit waits for it.
  const { loading: accessLoading, allowed: accessAllowed } = useFeatureAccess('ai_traffic')
  const setConnected = useAITrafficStore((s) => s.setConnected)

  // Connection is SetupGate's (docs/platform/ui-conventions.md): answered from the remembered status, so a
  // connected workspace renders at once. The header's connected flag follows the same answer.
  const { ready: setupReady } = useSetupStatus('ai_traffic')
  useEffect(() => {
    if (setupReady !== undefined) setConnected(workspaceSlug, sampleMode || setupReady)
  }, [setupReady, sampleMode, workspaceSlug, setConnected])

  /*
   * Start this tab's numbers alongside the plan and setup checks instead of after them: on a
   * first-ever visit those gates each wait on a request.
   * Skipped once either says no, so a locked or unconnected workspace does not pay for a 403.
   */
  const qc = useQueryClient()
  const filters = useTrafficFilters()
  useEffect(() => {
    if ((!accessLoading && !accessAllowed) || setupReady === false) return
    prefetchTabData(qc, tab, workspaceSlug, filters, sampleMode)
  }, [tab, workspaceSlug, sampleMode]) // eslint-disable-line react-hooks/exhaustive-deps

  usePageLayout({
    activeTab: 'ai-traffic',
    secondHeader: <AITrafficHeader activeTab={tab} />,
    noTopPadding: true,
  })

  if (accessLoading) return <RouteSkeleton variant="page" />
  if (!accessAllowed) return <FeatureGate feature="ai_traffic" preview={<AITrafficTabPreview tab={tab} />} />

  if (tab === 'settings') return <AITrafficSettings />

  return (
    <SetupGate feature="ai_traffic" preview={<AITrafficTabPreview tab={tab} />} setup={(api) => <AITrafficSetup refresh={api.refresh} />}>
      {tab === 'analytics' && <AITrafficMonitor workspaceSlug={workspaceSlug} sampleMode={sampleMode} />}
      {tab === 'pages' && <PagesTab workspaceSlug={workspaceSlug} sampleMode={sampleMode} />}
      {tab === 'audit-logs' && <AuditLogsTab workspaceSlug={workspaceSlug} sampleMode={sampleMode} />}
    </SetupGate>
  )
}
