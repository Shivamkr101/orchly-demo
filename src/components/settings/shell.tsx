'use client'

/**
 * The settings shell: the shared section layout (ui/section-layout) with the settings nav. The
 * workspace route renders it as its layout, so the nav stays mounted while the section changes.
 * Until the workspace is known the section shows its loading state, with its real header.
 */
import { useWorkspaceStore } from '@/stores/workspace-store'
import { SectionLayout, SectionPageSkeleton } from '@/components/ui/section-layout'
import { useSignupPolicy } from '@/hooks/useSignupPolicy'
import { settingsNav } from './nav'
import { DEFAULT_SETTINGS_SECTION, isSettingsSection } from './section-ids'

export function SettingsShell({ slug, section, children }: { slug?: string; section?: string; children: React.ReactNode }) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id)
  const active = isSettingsSection(section) ? section : DEFAULT_SETTINGS_SECTION
  // Without a workspace in the URL (the standalone /settings route) a link names the section and
  // the route forwards it once the workspace is known.
  const href = (id: string) => (slug ? `/${slug}/settings/${id}` : `/settings?tab=${id}`)

  const installOwner = useSignupPolicy().data?.isOwner ?? false
  const groups = settingsNav({ installOwner })
  return (
    <SectionLayout label="Settings" groups={groups} active={active} href={href}>
      {workspaceId && slug ? children : <SectionPageSkeleton groups={groups} id={active} />}
    </SectionLayout>
  )
}
