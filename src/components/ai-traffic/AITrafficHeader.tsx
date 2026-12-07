'use client'
import { ChartBarIcon, ClipboardDocumentListIcon, Cog6ToothIcon, DocumentTextIcon, GlobeAltIcon } from '@heroicons/react/24/solid'

import React from 'react'
import { useRouter, useParams } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { AI_TRAFFIC_PLATFORMS } from '@/lib/platforms'
import { useFeatureAccess } from '@/hooks/useFeatureAccess'
import { useAITrafficStore } from '@/stores/ai-traffic-store'
import { useSampleMode } from '@/lib/edition/sample'
import { prefetchTabData, useTrafficFilters } from './queries'
import { loadAuditLogsTab, loadPagesTab, loadSettingsTab } from './tab-loaders'

const TAB_CODE: Record<string, () => Promise<unknown>> = {
  pages: loadPagesTab,
  'audit-logs': loadAuditLogsTab,
  settings: loadSettingsTab,
}

/**
 * Tab row for AI Traffic, with the platform and date filters on every data tab.
 *
 * Takes no filter props: it is mounted through usePageLayout, which never re-renders it from the
 * page, so it reads the filters and the connection state from useAITrafficStore instead.
 */
export function AITrafficHeader({ activeTab }: { activeTab: string }) {
  const router = useRouter()
  const params = useParams()
  const workspaceSlug = params.workspaceSlug as string
  const { allowed, loading } = useFeatureAccess('ai_traffic')
  const { platformFilter, setPlatformFilter, dateRange, customDateRange, setDateRange, connectedSlug } = useAITrafficStore()
  const sampleMode = useSampleMode()
  const filters = useTrafficFilters()
  const qc = useQueryClient()
  const connected = connectedSlug === workspaceSlug

  const handleTabChange = (tab: string) => {
    router.push(`/${workspaceSlug}/ai-traffic/${tab}`)
  }

  // Pointing at a tab starts its code and its first read, so the click lands on data.
  const warm = (tab: string) => {
    if (tab === activeTab) return
    router.prefetch(`/${workspaceSlug}/ai-traffic/${tab}`)
    void TAB_CODE[tab]?.()
    if (allowed && (connected || tab === 'settings')) prefetchTabData(qc, tab, workspaceSlug, filters, sampleMode)
  }

  // Locked: hide the tabs and controls so they don't sit above the upgrade screen. While the plan
  // is still resolving they stay, so a paying user never sees them blink out and back.
  if (!allowed && !loading) return null

  const actions = connected && activeTab !== 'settings' ? (
    <div className="flex items-center gap-2">
      <PlatformSelect value={platformFilter} onChange={setPlatformFilter} />
      <DateRangePicker value={dateRange} onChange={setDateRange} customDateRange={customDateRange} />
    </div>
  ) : null

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange}>
      <TabsList actions={actions}>
        {TABS.map((t) => (
          <TabsTrigger key={t.key} value={t.key} icon={t.icon} onMouseEnter={() => warm(t.key)} onFocus={() => warm(t.key)}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

const TABS = [
  { key: 'analytics', label: 'Analytics', icon: ChartBarIcon },
  { key: 'pages', label: 'Pages', icon: DocumentTextIcon },
  { key: 'audit-logs', label: 'Traffic log', icon: ClipboardDocumentListIcon },
  { key: 'settings', label: 'Settings', icon: Cog6ToothIcon },
]

/**
 * Platform filter shared by every tab: searchable and height-capped, since the platform list is long.
 * "All Platforms" is not a product, so it gets a globe, not a logo.
 */
const PLATFORM_OPTIONS: ComboboxOption[] = AI_TRAFFIC_PLATFORMS.map((p) => ({
  value: p.value,
  label: p.label,
  icon: p.value === 'all' ? <GlobeAltIcon className="size-4 text-muted-foreground" /> : p.icon,
}))

function PlatformSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Combobox
      options={PLATFORM_OPTIONS}
      value={value}
      onValueChange={onChange}
      active={value !== 'all'}
      placeholder="All Platforms"
      searchPlaceholder="Search platforms…"
      emptyMessage="No platforms"
      className="w-44"
    />
  )
}
