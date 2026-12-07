'use client'

import { use } from 'react'
import { notFound, redirect, useParams } from 'next/navigation'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { RENAMED_SETTINGS_SECTIONS, isSettingsSection } from '@/components/settings/section-ids'

export default function SettingsSectionPage({ params }: { params: Promise<{ settingsTab: string }> }) {
  const { settingsTab } = use(params)
  const workspaceSlug = useParams().workspaceSlug as string
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  // An old section id (a bookmark to /settings/personal) moves to its new name.
  const renamed = RENAMED_SETTINGS_SECTIONS[settingsTab]
  if (renamed) redirect(`/${workspaceSlug}/settings/${renamed}`)
  // A typed-in section that does not exist would otherwise show an empty page.
  if (!isSettingsSection(settingsTab)) notFound()
  // The layout shows the loading state until the workspace is known.
  if (!workspaceId) return null
  return <SettingsPage workspaceId={workspaceId} section={settingsTab} />
}
