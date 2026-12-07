'use client'
import { ChartBarIcon } from '@heroicons/react/24/solid'

import React from 'react'
import dynamic from 'next/dynamic'
import { SetupCard, PreviewBackdrop } from '@/components/ui/empty-state'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import type { SetupApi } from '@/components/setup/SetupGate'
import { MethodPicker } from './MethodPicker'
import { AITrafficPreview } from './AITrafficPreview'
import { loadAuditLogsTab, loadPagesTab } from './tab-loaders'
import { useSample } from '@/lib/edition/sample'
import type { StatusCodeRow } from './StatusCodesCard'

// Previews of the table tabs load with their own code, so the setup card does not ship them.
const PagesTab = dynamic(() => loadPagesTab().then((m) => m.PagesTab))
const AuditLogsTab = dynamic(() => loadAuditLogsTab().then((m) => m.AuditLogsTab))

/**
 * AI Traffic's setup card: pick where the site is hosted and connect it. Each method says whether it
 * sees crawlers and people or people only; the help article explains the difference.
 */
export function AITrafficSetup({ refresh }: Pick<SetupApi, 'refresh'>) {
  return (
    <SetupCard
      icon={ChartBarIcon}
      title="Connect AI traffic tracking"
      description="See which AI crawlers read your site, and when people click through from ChatGPT, Perplexity and Copilot."
      docs={['aiTraffic', 'connectCms']}
    >
      <MethodPicker variant="tiles" onConnected={refresh} />
    </SetupCard>
  )
}

/**
 * The tab being opened, behind the card. The table tabs need sample answers to fill them; without
 * any (the community edition), every tab shows the Analytics preview.
 */
export function AITrafficTabPreview({ tab }: { tab: string }) {
  const statusCodes = useSample<StatusCodeRow[]>('ai-traffic.statusCodes')
  if (statusCodes && tab === 'pages') return <PagesTab workspaceSlug="" sampleMode />
  if (statusCodes && tab === 'audit-logs') return <AuditLogsTab workspaceSlug="" sampleMode />
  return <AITrafficPreview statusCodes={statusCodes} />
}

/**
 * The setup screen outside SetupGate: the Analytics tab's defensive fallback when the integration it
 * loads turns out unusable (removed elsewhere since the last check). It also asks the gate to
 * re-check, so the next visit lands here directly.
 */
export function AITrafficSetupScreen({ tab }: { tab: string }) {
  const { refresh } = useSetupStatus('ai_traffic')
  React.useEffect(() => { void refresh() }, [refresh])
  return (
    <PreviewBackdrop tall preview={<AITrafficTabPreview tab={tab} />}>
      <AITrafficSetup refresh={refresh} />
    </PreviewBackdrop>
  )
}
