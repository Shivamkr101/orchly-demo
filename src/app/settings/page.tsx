'use client'

import { Suspense, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { StandaloneLayout } from '@/components/layout/StandaloneLayout'
import { SettingsShell } from '@/components/settings/shell'
import { DEFAULT_SETTINGS_SECTION, RENAMED_SETTINGS_SECTIONS, isSettingsSection } from '@/components/settings/section-ids'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useAuthStore } from '@/stores/auth-store'

/**
 * Settings live under the workspace (/<workspace>/settings/<section>). This route, reached without
 * one, shows the same nav while the workspace loads, then forwards to the section it names.
 */
function SettingsRedirect() {
  const router = useRouter()
  const tab = useSearchParams().get('tab') ?? undefined
  const section = (tab && RENAMED_SETTINGS_SECTIONS[tab]) || (isSettingsSection(tab) ? tab : DEFAULT_SETTINGS_SECTION)
  const { currentWorkspace, workspaces, loading, loadWorkspaces } = useWorkspaceStore()
  const { user, loading: authLoading } = useAuthStore()
  // With no workspace in the URL, the first one the user has is where settings open.
  const slug = currentWorkspace?.slug ?? (loading ? undefined : workspaces[0]?.slug)

  useEffect(() => {
    if (!authLoading && user && !currentWorkspace && workspaces.length === 0) loadWorkspaces()
  }, [authLoading, user, currentWorkspace, workspaces.length, loadWorkspaces])

  useEffect(() => {
    if (slug) router.replace(`/${slug}/settings/${section}`)
  }, [router, slug, section])

  return (
    <StandaloneLayout activeTab="settings" noTopPadding>
      <SettingsShell section={section}>{null}</SettingsShell>
    </StandaloneLayout>
  )
}

export default function SettingsRoute() {
  return (
    <Suspense>
      <SettingsRedirect />
    </Suspense>
  )
}
