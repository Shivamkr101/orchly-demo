'use client'

import { useParams } from 'next/navigation'
import { usePageLayout } from '@/contexts/LayoutContext'
import { SettingsShell } from '@/components/settings/shell'

/* The settings nav stays mounted while the section segment changes. */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const params = useParams()
  usePageLayout({ activeTab: 'settings', noTopPadding: true })
  return (
    <SettingsShell slug={params.workspaceSlug as string} section={params.settingsTab as string | undefined}>
      {children}
    </SettingsShell>
  )
}
