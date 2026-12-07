import { sectionHeader, type SectionNavGroup } from '@/components/ui/section-layout'
import { SETTINGS_GROUPS, settingsSections } from './registry'
import './section-ids'

export type SettingsSectionId = string

/**
 * The settings nav: sections grouped by what they belong to, in group order. Install sections are
 * left out unless the viewer owns this self-hosted install.
 */
export function settingsNav({ installOwner = true }: { installOwner?: boolean } = {}): SectionNavGroup[] {
  const sections = settingsSections.list().filter((s) => installOwner || !s.installOwnerOnly)
  return SETTINGS_GROUPS
    .map((group) => ({ label: group, items: sections.filter((s) => s.group === group) }))
    .filter((g) => g.items.length > 0)
}

/** A settings page's header props (icon, title, description). */
export function settingsHeader(id: SettingsSectionId) {
  return sectionHeader(settingsNav(), id)
}
