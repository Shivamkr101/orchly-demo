import { redirect } from 'next/navigation'
import { DEFAULT_SETTINGS_SECTION, RENAMED_SETTINGS_SECTIONS, isSettingsSection } from '@/components/settings/section-ids'

/**
 * Settings sections are routes (/settings/team). The bare path opens the default section, and a
 * ?tab= link (the upgrade prompts use one) lands on the section it names.
 */
export default async function SettingsIndex({ params, searchParams }: { params: Promise<{ workspaceSlug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ workspaceSlug }, { tab }] = await Promise.all([params, searchParams])
  const section = (tab && RENAMED_SETTINGS_SECTIONS[tab]) || (isSettingsSection(tab) ? tab : DEFAULT_SETTINGS_SECTION)
  redirect(`/${workspaceSlug}/settings/${section}`)
}
